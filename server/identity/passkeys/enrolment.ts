/**
 * One-time enrolment links for managed accounts (ADR-0016, "Signing in").
 *
 * A managed account never signs in or recovers by email: its sign-in address
 * is its own `name@` inbox, which it opens through the platform. Instead,
 * someone with `passkeys.reset` issues a link after checking their own fresh
 * passkey, and gives it to the person out of band (in person, by phone or on
 * Discord), never by email. The route that issues it checks the permission,
 * the two-people rule for the lead and deputy, and writes the audit entry.
 *
 * - It lasts 24 hours at most and is single use. Only its SHA-256 is kept.
 * - Issuing a new link for someone replaces any link they already had.
 * - A `recovery` link revokes all the person's passkeys when it is used.
 *   The route that finishes it also ends their sessions.
 */
import type { BatchItem } from 'drizzle-orm/batch'
import { and, eq, gt } from 'drizzle-orm'
import { people } from '../../db/schema/identity'
import { enrolmentLinks, type EnrolmentKind } from '../../db/schema/passkeys'
import { randomToken, sha256Hex } from '../../utils/auth/crypto'
import { canSignIn } from '../people'
import { IdentityError, type IdentityStore } from '../store'
import { revokeAllPasskeys } from './passkeys'

export const ENROLMENT_SECONDS = 24 * 60 * 60

/** Issues a link and returns its token, to be shown once to the issuer. */
export async function issueEnrolmentLink(
  store: IdentityStore,
  input: { personId: string; kind: EnrolmentKind; issuedBy: string; now: number },
  also: BatchItem<'sqlite'>[] = [],
): Promise<{ token: string; expiresAt: number }> {
  const [person] = await store.db.select().from(people).where(eq(people.id, input.personId))
  if (!person) throw new IdentityError('person_not_found')
  if (person.kind !== 'managed') throw new IdentityError('enrolment_not_for_own_email')
  if (person.status === 'suspended' || person.status === 'closed') {
    throw new IdentityError('cannot_sign_in')
  }
  const token = randomToken()
  const expiresAt = input.now + ENROLMENT_SECONDS
  await store.db.batch([
    store.db.delete(enrolmentLinks).where(eq(enrolmentLinks.personId, input.personId)),
    store.db.insert(enrolmentLinks).values({
      tokenHash: await sha256Hex(token),
      personId: input.personId,
      kind: input.kind,
      issuedBy: input.issuedBy,
      createdAt: input.now,
      expiresAt,
    }),
    ...also,
  ])
  return { token, expiresAt }
}

/** Whose link this is, without using it, so the enrolment page can start. */
export async function peekEnrolmentLink(
  store: IdentityStore,
  token: string | undefined,
  now: number,
): Promise<{ personId: string; kind: EnrolmentKind } | null> {
  if (!token || token.length > 100) return null
  const [row] = await store.db
    .select({ personId: enrolmentLinks.personId, kind: enrolmentLinks.kind })
    .from(enrolmentLinks)
    .where(
      and(eq(enrolmentLinks.tokenHash, await sha256Hex(token)), gt(enrolmentLinks.expiresAt, now)),
    )
  return row ?? null
}

/**
 * Uses a link, once, after the new passkey has been checked and stored, so a
 * failed enrolment leaves the link usable. A recovery link then revokes
 * every other passkey the person had. Throws `enrolment_link_invalid` for an
 * unknown, used or expired link, or one for somebody else.
 */
export async function useEnrolmentLink(
  store: IdentityStore,
  token: string | undefined,
  input: { personId: string; keepPasskeyId: string; now: number },
): Promise<{ personId: string; kind: EnrolmentKind; revokedPasskeys: number }> {
  if (!token || token.length > 100) throw new IdentityError('enrolment_link_invalid')
  const [row] = await store.db
    .delete(enrolmentLinks)
    .where(eq(enrolmentLinks.tokenHash, await sha256Hex(token)))
    .returning()
  if (!row || row.expiresAt <= input.now || row.personId !== input.personId) {
    throw new IdentityError('enrolment_link_invalid')
  }
  const [person] = await store.db.select().from(people).where(eq(people.id, row.personId))
  if (!person || !canSignIn(person)) throw new IdentityError('cannot_sign_in')
  const revokedPasskeys =
    row.kind === 'recovery'
      ? await revokeAllPasskeys(store, row.personId, { except: input.keepPasskeyId })
      : 0
  return { personId: row.personId, kind: row.kind, revokedPasskeys }
}
