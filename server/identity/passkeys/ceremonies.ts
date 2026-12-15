/**
 * WebAuthn ceremonies in progress (ADR-0016 step 2b, #232).
 *
 * Starting a sign-in or an enrolment stores its challenge, keyed by the
 * SHA-256 of a random value that goes to the browser in an HttpOnly cookie,
 * so the ceremony can be finished only in the browser that started it.
 * Finishing it deletes the row in the same statement that reads it, so a
 * replayed response can never be checked against the same challenge twice.
 * Starting another ceremony stores a new row under a new cookie value. The
 * browser keeps only the newest cookie, so an older row can no longer be
 * finished there; it expires after ten minutes and the daily job removes it.
 */
import { eq } from 'drizzle-orm'
import { randomToken, sha256Hex } from '../../utils/auth/crypto'
import { webauthnCeremonies, type CeremonyPurpose } from '../../db/schema/passkeys'
import type { IdentityStore } from '../store'

export const CEREMONY_COOKIE = '__Host-kinmeet_passkey'
export const CEREMONY_SECONDS = 10 * 60

export interface StartedCeremony {
  /** The cookie value. Only its hash is stored. */
  binding: string
  expiresAt: number
}

export interface Ceremony {
  purpose: CeremonyPurpose
  challenge: string
  personId: string | null
}

export async function startCeremony(
  store: Pick<IdentityStore, 'db'>,
  input: { purpose: CeremonyPurpose; challenge: string; personId: string | null; now: number },
): Promise<StartedCeremony> {
  const binding = randomToken()
  const expiresAt = input.now + CEREMONY_SECONDS
  await store.db.insert(webauthnCeremonies).values({
    bindingHash: await sha256Hex(binding),
    purpose: input.purpose,
    challenge: input.challenge,
    personId: input.personId,
    createdAt: input.now,
    expiresAt,
  })
  return { binding, expiresAt }
}

/**
 * Takes the ceremony behind a cookie value, once. Returns `null` when there
 * is none, it has expired, or it was started for something else.
 */
export async function takeCeremony(
  store: Pick<IdentityStore, 'db'>,
  input: { binding: string | undefined; purpose: CeremonyPurpose; now: number },
): Promise<Ceremony | null> {
  if (!input.binding || input.binding.length > 100) return null
  const hash = await sha256Hex(input.binding)
  // Deleted whatever its purpose or age, so a mismatched attempt can't be retried.
  const [row] = await store.db
    .delete(webauthnCeremonies)
    .where(eq(webauthnCeremonies.bindingHash, hash))
    .returning()
  if (!row || row.purpose !== input.purpose || row.expiresAt <= input.now) return null
  return { purpose: row.purpose, challenge: row.challenge, personId: row.personId }
}
