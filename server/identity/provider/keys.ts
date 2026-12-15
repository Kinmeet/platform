/**
 * The provider's ES256 signing keys (ADR-0016 "The provider").
 *
 * Ported from the Kinmeet mail fork (`server/lib/oidc/keys.ts`, AGPL-3.0),
 * with two changes:
 *
 * - **The private key is never stored in clear.** Its JWK is sealed in the
 *   standard tier (ADR-0015) for (`oidc_signing_keys`, kid, `private_jwk`),
 *   so a copy of the table can't sign anything. Only the public half is in
 *   clear, and the migration refuses a public JWK with a private part.
 * - **No cache in a module variable.** Keys are read for each call from the
 *   store the caller passes, so there is no state to leak between tests or
 *   requests. Opening one key is cheap next to a D1 round trip.
 *
 * Rotation: `rotateSigningKey` makes a new key and retires the others. A
 * retired key stays in the JWKS for `RETIRED_KEY_SECONDS`, longer than any
 * token it signed can live, so clients can still check those tokens.
 */
import { and, desc, gt, isNull, lt, ne, or } from 'drizzle-orm'
import { open, seal } from '../../crypto/envelope'
import { oidcSigningKeys, type OidcSigningKey } from '../../db/schema/oidc'
import { base64url } from '../../utils/auth/crypto'
import { nowSeconds, type IdentityStore } from '../store'
import { ES256_PARAMS, type SigningKey } from './jwt'

/** A retired key is still published for a day; tokens it signed last 15 minutes. */
export const RETIRED_KEY_SECONDS = 24 * 60 * 60
/** Retired keys are deleted from the table after 30 days. */
export const RETIRED_KEY_DELETE_SECONDS = 30 * 24 * 60 * 60

export type PublicJwk = JsonWebKey & { kid: string; use: 'sig'; alg: 'ES256' }

function place(kid: string) {
  return { table: 'oidc_signing_keys', id: kid, column: 'private_jwk' }
}

function publicPart(jwk: JsonWebKey, kid: string): PublicJwk {
  return { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, kid, use: 'sig', alg: 'ES256' }
}

/** Makes a new signing key and stores it, sealed. Returns its `kid`. */
export async function createSigningKey(
  store: IdentityStore,
  now: number = nowSeconds(),
): Promise<string> {
  const pair = (await crypto.subtle.generateKey(ES256_PARAMS, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair
  const privateJwk = (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey
  const kid = base64url(crypto.getRandomValues(new Uint8Array(12)))
  await store.db.insert(oidcSigningKeys).values({
    kid,
    privateJwkSealed: await seal(store.ring, place(kid), JSON.stringify(privateJwk)),
    publicJwk: JSON.stringify(publicPart(privateJwk, kid)),
    createdAt: now,
  })
  return kid
}

/**
 * Makes a new key and retires every other current key, so new tokens are
 * signed with the new one. Keys retired more than 30 days ago are deleted.
 */
export async function rotateSigningKey(
  store: IdentityStore,
  now: number = nowSeconds(),
): Promise<string> {
  const kid = await createSigningKey(store, now)
  await store.db
    .update(oidcSigningKeys)
    .set({ retiredAt: now })
    .where(and(isNull(oidcSigningKeys.retiredAt), ne(oidcSigningKeys.kid, kid)))
  await store.db
    .delete(oidcSigningKeys)
    .where(lt(oidcSigningKeys.retiredAt, now - RETIRED_KEY_DELETE_SECONDS))
  return kid
}

async function current(store: IdentityStore): Promise<OidcSigningKey[]> {
  return store.db
    .select()
    .from(oidcSigningKeys)
    .where(isNull(oidcSigningKeys.retiredAt))
    .orderBy(desc(oidcSigningKeys.createdAt), desc(oidcSigningKeys.kid))
}

/** The key that signs new tokens: the newest current one, made on first use. */
export async function currentSigningKey(
  store: IdentityStore,
  now: number = nowSeconds(),
): Promise<SigningKey> {
  let rows = await current(store)
  if (rows.length === 0) {
    await createSigningKey(store, now)
    rows = await current(store)
  }
  const newest = rows[0]!
  const jwk = JSON.parse(await open(store.ring, place(newest.kid), newest.privateJwkSealed))
  const privateKey = await crypto.subtle.importKey('jwk', jwk as JsonWebKey, ES256_PARAMS, false, [
    'sign',
  ])
  return { kid: newest.kid, privateKey }
}

/** Keys that are current or were retired recently enough to still be published. */
async function published(store: IdentityStore, now: number): Promise<OidcSigningKey[]> {
  return store.db
    .select()
    .from(oidcSigningKeys)
    .where(
      or(
        isNull(oidcSigningKeys.retiredAt),
        gt(oidcSigningKeys.retiredAt, now - RETIRED_KEY_SECONDS),
      ),
    )
    .orderBy(desc(oidcSigningKeys.createdAt), desc(oidcSigningKeys.kid))
}

/** The JWKS document: public keys only. */
export async function jwks(
  store: IdentityStore,
  now: number = nowSeconds(),
): Promise<{ keys: PublicJwk[] }> {
  const rows = await published(store, now)
  return { keys: rows.map((row) => JSON.parse(row.publicJwk) as PublicJwk) }
}

/** The public key for a `kid`, if it is still published. */
export async function verificationKey(
  store: IdentityStore,
  kid: string,
  now: number = nowSeconds(),
): Promise<CryptoKey | null> {
  const row = (await published(store, now)).find((key) => key.kid === kid)
  if (!row) return null
  return crypto.subtle.importKey('jwk', JSON.parse(row.publicJwk), ES256_PARAMS, false, ['verify'])
}
