/**
 * Enrolling and checking passkeys (ADR-0016 step 2b, #232; plan D-19).
 *
 * Moved from the Kinmeet mail fork's `server/lib/auth/webauthn/service.ts`
 * (AGPL-3.0) and reshaped for `people`:
 *
 * - Passkeys are discoverable and user verification is always required, so
 *   one passkey is a complete sign-in (no passwords or codes, ADR-0016).
 * - The origin is checked against exactly one value from `passkeyConfig`.
 * - The user handle is the person's id, and a sign-in must carry it.
 * - A counter that goes backwards refuses the sign-in (a cloned key).
 * - Suspended and closed people can't sign in or enrol.
 * - PRF is asked for at enrolment so it is ready (plan 22), but nothing
 *   here reads its output: it must not unlock sealed data while unreviewed
 *   code is served under `kinmeet.org.uk` (plan D-56).
 */
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server'
import { and, eq, lt, ne } from 'drizzle-orm'
import { base64url, fromBase64url } from '../../utils/auth/crypto'
import { people, type Person } from '../../db/schema/identity'
import { passkeys, type Passkey } from '../../db/schema/passkeys'
import { canSignIn } from '../people'
import { IdentityError, type IdentityStore } from '../store'
import type { PasskeyConfig } from './config'

const transportNames: ReadonlySet<string> = new Set([
  'ble',
  'cable',
  'hybrid',
  'internal',
  'nfc',
  'smart-card',
  'usb',
])

function transportsOf(row: Pick<Passkey, 'transports'>): AuthenticatorTransport[] {
  try {
    const value: unknown = JSON.parse(row.transports)
    return Array.isArray(value)
      ? value.filter((t): t is AuthenticatorTransport => transportNames.has(t as string))
      : []
  } catch {
    return []
  }
}

export async function listPasskeys(store: IdentityStore, personId: string): Promise<Passkey[]> {
  return store.db.select().from(passkeys).where(eq(passkeys.personId, personId))
}

/** Options for enrolling a passkey. `userName` is shown only on the person's own device. */
export async function registrationOptions(
  store: IdentityStore,
  config: PasskeyConfig,
  person: { id: string; userName: string; displayName: string },
): Promise<PublicKeyCredentialCreationOptionsJSON> {
  const existing = await listPasskeys(store, person.id)
  return generateRegistrationOptions({
    rpName: config.rpName,
    rpID: config.rpID,
    userName: person.userName,
    userDisplayName: person.displayName,
    userID: new TextEncoder().encode(person.id),
    attestationType: 'none',
    excludeCredentials: existing.map((row) => ({
      id: row.credentialId,
      transports: transportsOf(row),
    })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    extensions: { prf: {} },
  })
}

/** Options for a sign-in or a passkey re-check; discoverable, so no list of passkeys is given. */
export async function authenticationOptions(
  config: PasskeyConfig,
): Promise<PublicKeyCredentialRequestOptionsJSON> {
  return generateAuthenticationOptions({ rpID: config.rpID, userVerification: 'required' })
}

/** The person id a passkey's user handle carries, or null if it is malformed. */
function userHandleOf(handle: string): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(fromBase64url(handle))
  } catch {
    return null
  }
}

async function signInable(store: IdentityStore, personId: string): Promise<Person> {
  const [person] = await store.db.select().from(people).where(eq(people.id, personId))
  if (!person) throw new IdentityError('person_not_found')
  if (!canSignIn(person)) throw new IdentityError('cannot_sign_in')
  return person
}

/**
 * Checks an enrolment and stores the passkey. The caller has already taken
 * the ceremony (`takeCeremony`), so `challenge` can't be used twice.
 */
export async function enrolPasskey(
  store: IdentityStore,
  config: PasskeyConfig,
  input: {
    personId: string
    challenge: string
    response: RegistrationResponseJSON
    now: number
  },
): Promise<Passkey> {
  await signInable(store, input.personId)
  let verification: Awaited<ReturnType<typeof verifyRegistrationResponse>>
  try {
    verification = await verifyRegistrationResponse({
      response: input.response,
      expectedChallenge: input.challenge,
      expectedOrigin: config.origin,
      expectedRPID: config.rpID,
      requireUserVerification: true,
    })
  } catch {
    throw new IdentityError('passkey_invalid')
  }
  if (!verification.verified) throw new IdentityError('passkey_invalid')
  const info = verification.registrationInfo
  const row = {
    id: crypto.randomUUID(),
    personId: input.personId,
    credentialId: info.credential.id,
    publicKey: base64url(info.credential.publicKey),
    counter: info.credential.counter,
    transports: JSON.stringify(
      (info.credential.transports ?? []).filter((t) => transportNames.has(t)),
    ),
    deviceType: info.credentialDeviceType,
    backedUp: info.credentialBackedUp,
    createdAt: input.now,
    lastUsedAt: null,
  } satisfies Passkey
  // The credential id is unique: a passkey can't be enrolled twice, or for someone else.
  const inserted = await store.db
    .insert(passkeys)
    .values(row)
    .onConflictDoNothing()
    .returning({ id: passkeys.id })
  if (inserted.length !== 1) throw new IdentityError('passkey_invalid')
  return row
}

/**
 * Checks a sign-in or a re-check and returns who it was. When `personId` is
 * given (a re-check), the passkey must be theirs.
 */
export async function verifyPasskey(
  store: IdentityStore,
  config: PasskeyConfig,
  input: {
    challenge: string
    response: AuthenticationResponseJSON
    personId?: string | null
    now: number
  },
): Promise<{ person: Person; passkeyId: string }> {
  if (typeof input.response.id !== 'string' || input.response.id.length > 1366) {
    throw new IdentityError('passkey_not_found')
  }
  const [row] = await store.db
    .select()
    .from(passkeys)
    .where(eq(passkeys.credentialId, input.response.id))
  if (!row) throw new IdentityError('passkey_not_found')
  if (input.personId && input.personId !== row.personId) {
    throw new IdentityError('passkey_not_found')
  }
  // A discoverable passkey must carry the user handle it was enrolled with.
  const handle = input.response.response?.userHandle
  if (!handle || userHandleOf(handle) !== row.personId) {
    throw new IdentityError('passkey_not_found')
  }
  const person = await signInable(store, row.personId)

  let verification: Awaited<ReturnType<typeof verifyAuthenticationResponse>>
  try {
    verification = await verifyAuthenticationResponse({
      response: input.response,
      expectedChallenge: input.challenge,
      expectedOrigin: config.origin,
      expectedRPID: config.rpID,
      credential: {
        id: row.credentialId,
        publicKey: fromBase64url(row.publicKey),
        counter: row.counter,
        transports: transportsOf(row),
      },
      requireUserVerification: true,
    })
  } catch {
    throw new IdentityError('passkey_invalid')
  }
  if (!verification.verified) throw new IdentityError('passkey_invalid')

  // Compare-and-set, so two uses of a cloned key can't both pass.
  const next = verification.authenticationInfo.newCounter
  const counterOk =
    next === 0 && row.counter === 0 ? eq(passkeys.counter, 0) : lt(passkeys.counter, next)
  const updated = await store.db
    .update(passkeys)
    .set({
      counter: next,
      lastUsedAt: input.now,
      // WebAuthn Level 3: the backup state can change after enrolment.
      deviceType: verification.authenticationInfo.credentialDeviceType,
      backedUp: verification.authenticationInfo.credentialBackedUp,
    })
    .where(and(eq(passkeys.id, row.id), counterOk))
    .returning({ id: passkeys.id })
  if (updated.length !== 1) throw new IdentityError('passkey_counter_stale')
  return { person, passkeyId: row.id }
}

/** Removes one of a person's passkeys. */
export async function revokePasskey(
  store: IdentityStore,
  personId: string,
  passkeyId: string,
): Promise<void> {
  const removed = await store.db
    .delete(passkeys)
    .where(and(eq(passkeys.id, passkeyId), eq(passkeys.personId, personId)))
    .returning({ id: passkeys.id })
  if (removed.length !== 1) throw new IdentityError('passkey_not_found')
}

/** Removes all of a person's passkeys (recovery, ADR-0016), but `except`. Returns how many. */
export async function revokeAllPasskeys(
  store: IdentityStore,
  personId: string,
  options: { except?: string } = {},
): Promise<number> {
  const removed = await store.db
    .delete(passkeys)
    .where(
      options.except
        ? and(eq(passkeys.personId, personId), ne(passkeys.id, options.except))
        : eq(passkeys.personId, personId),
    )
    .returning({ id: passkeys.id })
  return removed.length
}
