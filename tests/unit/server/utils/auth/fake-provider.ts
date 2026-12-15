// A made-up Kinmeet mail for tests: discovery, keys, token and revocation
// endpoints, answered by a mocked fetch. Tokens are signed with a key made
// for each test run. Nothing here is a real provider, person or secret.
import { vi } from 'vitest'
import { base64url } from '../../../../../server/utils/auth/crypto'
import { CLIENT_ID, ISSUER } from './signed-in'

export interface FakeProvider {
  /** Claims for the next ID token the token endpoint gives out. */
  claims: Record<string, unknown>
  /** Set to make the token endpoint refuse (400) or fail (500). */
  tokenStatus: number
  tokenRequests: URLSearchParams[]
  revoked: string[]
  sign: (claims: Record<string, unknown>, kid?: string) => Promise<string>
}

export function baseClaims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const now = Math.floor(Date.now() / 1000)
  return {
    iss: ISSUER,
    sub: 'usr_testorganiser',
    aud: CLIENT_ID,
    azp: CLIENT_ID,
    iat: now,
    exp: now + 900,
    auth_time: now,
    amr: ['hwk', 'user'],
    email: 'test.organiser@example.org',
    email_verified: true,
    name: 'Test Organiser',
    roles: ['secretary', 'chair'],
    ...overrides,
  }
}

export async function fakeProvider(): Promise<FakeProvider> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair
  const jwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey
  let counter = 0

  const sign = async (claims: Record<string, unknown>, kid = 'test-key') => {
    const enc = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)))
    const head = enc({ alg: 'ES256', kid, typ: 'JWT' })
    const body = enc(claims)
    const signature = new Uint8Array(
      await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        pair.privateKey,
        new TextEncoder().encode(`${head}.${body}`),
      ),
    )
    return `${head}.${body}.${base64url(signature)}`
  }

  const provider: FakeProvider = {
    claims: baseClaims(),
    tokenStatus: 200,
    tokenRequests: [],
    revoked: [],
    sign,
  }

  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url === `${ISSUER}/.well-known/openid-configuration`) {
      return Response.json({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/oauth/authorize`,
        token_endpoint: `${ISSUER}/oauth/token`,
        jwks_uri: `${ISSUER}/oauth/jwks`,
        revocation_endpoint: `${ISSUER}/oauth/revoke`,
        code_challenge_methods_supported: ['S256'],
      })
    }
    if (url === `${ISSUER}/oauth/jwks`) {
      return Response.json({ keys: [{ ...jwk, kid: 'test-key', alg: 'ES256', use: 'sig' }] })
    }
    if (url === `${ISSUER}/oauth/token`) {
      const body = new URLSearchParams(String(init?.body ?? ''))
      provider.tokenRequests.push(body)
      if (provider.tokenStatus !== 200) {
        return Response.json({ error: 'invalid_grant' }, { status: provider.tokenStatus })
      }
      counter += 1
      return Response.json({
        access_token: 'test-access-token',
        token_type: 'Bearer',
        expires_in: 900,
        id_token: await sign(provider.claims),
        refresh_token: `mfrt_test_${counter}`,
        scope: 'openid profile email',
      })
    }
    if (url === `${ISSUER}/oauth/revoke`) {
      provider.revoked.push(new URLSearchParams(String(init?.body ?? '')).get('token') ?? '')
      return new Response(null, { status: 200 })
    }
    return new Response('not found', { status: 404 })
  })
  return provider
}
