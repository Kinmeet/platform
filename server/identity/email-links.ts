/**
 * Email sign-in links for own-email helpers (ADR-0016 "Signing in", #232).
 *
 * - **Own-email helpers only.** Managed accounts never sign in or recover by
 *   email link (ADR-0016): their sign-in address is their own `name@` inbox,
 *   and a link would let anyone who controls that mailbox in without a
 *   passkey. They use a passkey, and an enrolment link given out of band.
 * - **Nobody learns who has an account.** `requestEmailLink` says only
 *   whether to send a link; the route answers the same either way.
 * - **15 minutes, once.** Only the token's SHA-256 is kept, in D1 rather than
 *   KV, because KV can't guarantee single use (ADR-0016). Using a link
 *   deletes its row in the same statement that checks it, so two clicks
 *   can't both sign in and nothing of a used link is kept.
 * - **A few links an hour per person, in one statement.** The person is
 *   found by the blind index of their address (a keyed HMAC of the
 *   normalised address), so the address is never a key in clear. The count
 *   and the insert are one conditional `INSERT … SELECT … WHERE`, and D1 runs
 *   writes one at a time, so requests that arrive together can't all pass
 *   (ADR-0006's rule for publicly triggered emails).
 * - **Kept an hour.** Every request deletes rows past their hour, as does the
 *   daily job, so an unused row lasts an hour, or until the next request or
 *   the daily job after that (about 25 hours at the very most).
 */
import { and, eq, gt, lte, sql } from 'drizzle-orm'
import { emailSignInLinks } from '../db/schema/email-links'
import type { Person } from '../db/schema/identity'
import { randomToken, sha256Hex } from '../utils/auth/crypto'
import { canSignIn, findPersonByAddress, getPerson } from './people'
import { IdentityError, type IdentityStore } from './store'
import { EMAIL_LINK_SECONDS } from '../../shared/identity/email-links'

/** How long a link works: 15 minutes (ADR-0016), shared with the page and the email's copy. */
export { EMAIL_LINK_SECONDS }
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

  // Rows past their hour go first, everyone's (ADR-0016 retention).
  await store.db.delete(emailSignInLinks).where(lte(emailSignInLinks.deleteAfter, now))

  const token = randomToken()
  const tokenHash = await sha256Hex(token)
  // One statement: the count and the insert can't be split by another request.
  const written = await store.db.all<{ token_hash: string }>(sql`
    INSERT INTO email_sign_in_links (token_hash, person_id, created_at, expires_at, delete_after)
    SELECT ${tokenHash}, ${person.id}, ${now}, ${now + EMAIL_LINK_SECONDS},
      ${now + EMAIL_LINK_KEEP_SECONDS}
    WHERE (
      SELECT count(*) FROM email_sign_in_links
      WHERE person_id = ${person.id} AND created_at > ${now - EMAIL_LINK_KEEP_SECONDS}
    ) < ${EMAIL_LINKS_PER_HOUR}
    RETURNING token_hash`)
  if (written.length !== 1) return { outcome: 'rate_limited' }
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
    .delete(emailSignInLinks)
    .where(
      and(
        eq(emailSignInLinks.tokenHash, await sha256Hex(token)),
        gt(emailSignInLinks.expiresAt, now),
      ),
    )
    .returning({ personId: emailSignInLinks.personId })
  if (!used) throw new IdentityError('email_link_invalid')
  const person = await getPerson(store, used.personId)
  if (!person || !mayUseEmailLink(person)) throw new IdentityError('cannot_sign_in')
  return person
}
