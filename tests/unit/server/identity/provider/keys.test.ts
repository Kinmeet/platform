import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { open } from '../../../../../server/crypto/envelope'
import { ES256_PARAMS, signJwt, verifyJwt } from '../../../../../server/identity/provider/jwt'
import {
  currentSigningKey,
  jwks,
  RETIRED_KEY_DELETE_SECONDS,
  RETIRED_KEY_SECONDS,
  rotateSigningKey,
  verificationKey,
} from '../../../../../server/identity/provider/keys'
import type { IdentityStore } from '../../../../../server/identity/store'
import { base64url, fromBase64url } from '../../../../../server/utils/auth/crypto'
import { emptyTables, makeStore, NOW } from './fixtures'

let store: IdentityStore

beforeEach(async () => {
  store = await makeStore()
  await emptyTables()
})

async function pair() {
  const keys = (await crypto.subtle.generateKey(ES256_PARAMS, false, [
    'sign',
    'verify',
  ])) as CryptoKeyPair
  return { sign: { kid: 'test-kid-1', privateKey: keys.privateKey }, verify: keys.publicKey }
}

describe('ES256 tokens', () => {
  it('round-trips a payload', async () => {
    const { sign, verify } = await pair()
    const token = await signJwt({ sub: 'test-person', n: 1 }, sign, 'at+jwt')
    const result = await verifyJwt(token, async (kid) => (kid === 'test-kid-1' ? verify : null))
    expect(result?.header).toEqual({ alg: 'ES256', kid: 'test-kid-1', typ: 'at+jwt' })
    expect(result?.payload).toEqual({ sub: 'test-person', n: 1 })
  })

  it('refuses a changed payload, header or signature, and an unknown key', async () => {
    const { sign, verify } = await pair()
    const token = await signJwt({ sub: 'test-person', admin: false }, sign)
    const [head, body, signature] = token.split('.') as [string, string, string]
    const find = async () => verify
    const forged = base64url(
      new TextEncoder().encode(JSON.stringify({ sub: 'test-person', admin: true })),
    )
    expect(await verifyJwt(`${head}.${forged}.${signature}`, find)).toBeNull()
    const none = base64url(
      new TextEncoder().encode(JSON.stringify({ alg: 'none', kid: 'test-kid-1' })),
    )
    expect(await verifyJwt(`${none}.${body}.`, find)).toBeNull()
    expect(await verifyJwt(`${none}.${body}.${signature}`, find)).toBeNull()
    const hs = base64url(
      new TextEncoder().encode(JSON.stringify({ alg: 'HS256', kid: 'test-kid-1', typ: 'JWT' })),
    )
    expect(await verifyJwt(`${hs}.${body}.${signature}`, find)).toBeNull()
    const bytes = fromBase64url(signature)
    bytes[0] = bytes[0]! ^ 1
    expect(await verifyJwt(`${head}.${body}.${base64url(bytes)}`, find)).toBeNull()
    expect(await verifyJwt(token, async () => null)).toBeNull()
    expect(await verifyJwt('not.a.token', find)).toBeNull()
    expect(await verifyJwt(`${head}.${body}`, find)).toBeNull()
    // A different key pair's signature never passes.
    const other = await pair()
    expect(await verifyJwt(await signJwt({ sub: 'x' }, other.sign), find)).toBeNull()
  })
})

describe('signing keys', () => {
  it('stores the private key sealed, never in clear, and it opens', async () => {
    const key = await currentSigningKey(store, NOW)
    const row = await env.DB.prepare('SELECT * FROM oidc_signing_keys WHERE kid = ?')
      .bind(key.kid)
      .first<Record<string, string>>()
    expect(row).not.toBeNull()
    expect(row!.private_jwk_sealed).toMatch(/^e1\.v1\./)
    const publicJwk = JSON.parse(row!.public_jwk)
    expect(publicJwk.d).toBeUndefined()
    const opened = JSON.parse(
      await open(
        store.ring,
        { table: 'oidc_signing_keys', id: key.kid, column: 'private_jwk' },
        row!.private_jwk_sealed,
      ),
    )
    // The private scalar is only ever inside the sealed value.
    expect(typeof opened.d).toBe('string')
    expect(JSON.stringify(row)).not.toContain(opened.d)
    expect(opened.x).toBe(publicJwk.x)

    // A key sealed for another kid does not open as this one.
    await expect(
      open(
        store.ring,
        { table: 'oidc_signing_keys', id: 'another-kid', column: 'private_jwk' },
        row!.private_jwk_sealed,
      ),
    ).rejects.toThrow('envelope_open_failed')
  })

  it('refuses a private key stored in clear, and a public key with its private part', async () => {
    await expect(
      env.DB.prepare(
        `INSERT INTO oidc_signing_keys (kid, private_jwk_sealed, public_jwk, created_at)
         VALUES ('test-kid-clear', '{"kty":"EC","d":"made-up"}', '{"kty":"EC"}', ?)`,
      )
        .bind(NOW)
        .run(),
    ).rejects.toThrow(/CHECK/)
    await expect(
      env.DB.prepare(
        `INSERT INTO oidc_signing_keys (kid, private_jwk_sealed, public_jwk, created_at)
         VALUES ('test-kid-leaky', 'e1.v1.made-up', '{"kty":"EC","d":"made-up"}', ?)`,
      )
        .bind(NOW)
        .run(),
    ).rejects.toThrow(/CHECK/)
  })

  it('makes one key on first use and keeps using it', async () => {
    const first = await currentSigningKey(store, NOW)
    const again = await currentSigningKey(store, NOW + 1)
    expect(again.kid).toBe(first.kid)
    expect((await jwks(store, NOW)).keys.map((k) => k.kid)).toEqual([first.kid])
  })

  it('signs with the new key after a rotation, and keeps the old kid in the JWKS for a while', async () => {
    const old = await currentSigningKey(store, NOW)
    const token = await signJwt({ sub: 'test-person' }, old)
    const fresh = await rotateSigningKey(store, NOW + 10)
    expect((await currentSigningKey(store, NOW + 11)).kid).toBe(fresh)

    const published = await jwks(store, NOW + 11)
    expect(published.keys.map((k) => k.kid).sort()).toEqual([old.kid, fresh].sort())
    for (const key of published.keys) {
      expect(key).toMatchObject({ kty: 'EC', crv: 'P-256', use: 'sig', alg: 'ES256' })
      expect('d' in key).toBe(false)
    }
    // Tokens signed by the old key still check out while it is published.
    expect(await verifyJwt(token, (kid) => verificationKey(store, kid, NOW + 11))).not.toBeNull()

    // Once it has been retired for longer than any token lives, it is no longer published.
    const later = NOW + 10 + RETIRED_KEY_SECONDS
    expect((await jwks(store, later)).keys.map((k) => k.kid)).toEqual([fresh])
    expect(await verifyJwt(token, (kid) => verificationKey(store, kid, later))).toBeNull()

    // And a later rotation deletes keys retired long ago.
    await rotateSigningKey(store, NOW + 10 + RETIRED_KEY_DELETE_SECONDS + 1)
    const kids = await env.DB.prepare('SELECT kid FROM oidc_signing_keys').all<{ kid: string }>()
    expect(kids.results.map((r) => r.kid)).not.toContain(old.kid)
    expect(kids.results.map((r) => r.kid)).toContain(fresh)
  })
})
