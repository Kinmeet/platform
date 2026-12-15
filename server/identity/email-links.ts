/**
 * Email sign-in links for own-email helpers (ADR-0016 "Signing in", #232).
 *
 * - **Own-email helpers only.** Managed accounts never sign in or recover by
 *   email link (ADR-0016): their sign-in address is their own `name@` inbox,
 *   and a link would let anyone who controls that mailbox in without a
 *   passkey. They use a passkey, and an enrolment link given out of band.
 * - **Nobody learns who has an account.** `requestEmailLink` says only
 *   whether to send a link; the route answers the same either way.
 * - **15 minutes, once.** Only the token's SHA-256 is kept. Using a link sets
 *   `used_at` in the same statement that checks it, so two clicks can't both
 *   sign in.
 * - **A few links an hour per person.** The person is found by the blind
 *   index of their address (a keyed HMAC of the normalised address), and the
 *   limit counts their rows from the last hour, so the address is never a
 *   key in clear. Rows are kept for that hour, then deleted by the daily job.
 */
import { and, count, eq, gt, isNull } from 'drizzle-orm'
import { emailSignInLinks } from '../db/schema/email-links'
import type { Person } from '../db/schema/identity'
import { randomToken, sha256Hex } from '../utils/auth/crypto'
import { canSignIn, findPersonByAddress, getPerson } from './people'
import { IdentityError, type IdentityStore } from './store'

/** How long a link works: 15 minutes (ADR-0016). */
export const EMAIL_LINK_SECONDS = 15 * 60
/** How long a row is kept, and the window the per-person limit counts over. */
export const EMAIL_LINK_KEEP_SECONDS = 60 * 60
/** Links one person can be sent in that hour. */
export const EMAIL_LINKS_PER_HOUR = 3

/** Whether this person may sign in with an email link at all. */
export function mayUseEmailLink(row: Pick<Person, 'kind' | 'status'>): boolean {
  return row.kind === 'own_email' && canSignIn(row)
}

export type EmailLinkRequest =
  /** Send this token to the person's own sign-in address. */
  | { outcome: 'send'; personId: string; token: string }
  /** Send nothing: no account, a managed account, suspended or closed. */
  | { outcome: 'none' }
  /** Send nothing: this person has had enough links this hour. */
  | { outcome: 'rate_limited' }

/**
 * Decides whether a link goes out for this address and, if so, stores its
 * hash. The caller sends the token to the address held for the person, never
 * to anything else, and gives the same answer whatever the outcome.
 */
export async function requestEmailLink(
  store: IdentityStore,
  address: string,
  now: number,
): Promise<EmailLinkRequest> {
  const person = await findPersonByAddress(store, address)
  if (!person || !mayUseEmailLink(person)) return { outcome: 'none' }

  const [recent] = await store.db
    .select({ n: count() })
    .from(emailSignInLinks)
    .where(
      and(
        eq(emailSignInLinks.personId, person.id),
        gt(emailSignInLinks.createdAt, now - EMAIL_LINK_KEEP_SECONDS),
      ),
    )
  if ((recent?.n ?? 0) >= EMAIL_LINKS_PER_HOUR) return { outcome: 'rate_limited' }

  const token = randomToken()
  await store.db.insert(emailSignInLinks).values({
    tokenHash: await sha256Hex(token),
    personId: person.id,
    createdAt: now,
    expiresAt: now + EMAIL_LINK_SECONDS,
    usedAt: null,
    deleteAfter: now + EMAIL_LINK_KEEP_SECONDS,
  })
  return { outcome: 'send', personId: person.id, token }
}

/**
 * Uses a link, once, and returns the person it signs in. Throws
 * `email_link_invalid` for an unknown, used or expired link, and
 * `cannot_sign_in` for a person who may no longer use one (suspended,
 * closed, or moved to a managed account since it was sent).
 */
export async function redeemEmailLink(
  store: IdentityStore,
  token: string | undefined,
  now: number,
): Promise<Person> {
  if (!token || token.length > 100) throw new IdentityError('email_link_invalid')
  const [used] = await store.db
    .update(emailSignInLinks)
    .set({ usedAt: now })
    .where(
      and(
        eq(emailSignInLinks.tokenHash, await sha256Hex(token)),
        isNull(emailSignInLinks.usedAt),
        gt(emailSignInLinks.expiresAt, now),
      ),
    )
    .returning({ personId: emailSignInLinks.personId })
  if (!used) throw new IdentityError('email_link_invalid')
  const person = await getPerson(store, used.personId)
  if (!person || !mayUseEmailLink(person)) throw new IdentityError('cannot_sign_in')
  return person
}
