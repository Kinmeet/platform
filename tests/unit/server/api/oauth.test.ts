import { env } from 'cloudflare:test'
import { createApp, createRouter, toWebHandler, type EventHandler } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import securityHeaders from '../../../../server/middleware/00.security-headers'
import adminSignIn from '../../../../server/middleware/10.admin-sign-in'
import discoveryRoute from '../../../../server/routes/.well-known/openid-configuration.get'
import jwksRoute from '../../../../server/routes/oauth/jwks.get'
import authorizeRoute from '../../../../server/routes/oauth/authorize.get'
import tokenRoute from '../../../../server/routes/oauth/token.post'
import tokenPreflight from '../../../../server/routes/oauth/token.options'
import revokeRoute from '../../../../server/routes/oauth/revoke.post'
import userinfoRoute from '../../../../server/routes/oauth/userinfo'
import listApps from '../../../../server/api/admin/apps/index.get'
import registerApp from '../../../../server/api/admin/apps/index.post'
import rotateApp from '../../../../server/api/admin/apps/[id]/rotate.post'
import removeApp from '../../../../server/api/admin/apps/[id]/remove.post'
import appRedirects from '../../../../server/api/admin/apps/[id]/redirects.post'
import appAccess from '../../../../server/api/admin/apps/[id]/access.post'
import switchApp from '../../../../server/api/admin/apps/[id]/switch.post'
import appChanges from '../../../../server/api/admin/apps/[id]/changes.get'
import { createGroup, setMember } from '../../../../server/identity/groups'
import { invitePerson, recordSignIn, suspendPerson } from '../../../../server/identity/people'
import {
  findClient,
  registerClient,
  removeClient,
  rotateClientSecret,
  setClientAccess,
  setClientDisabled,
  setRedirectUris,
} from '../../../../server/identity/provider/clients'
import { verifyJwt } from '../../../../server/identity/provider/jwt'
import { endRole, grantRoleToPerson } from '../../../../server/identity/roles'
import { identityStoreFromEnv, type IdentityStore } from '../../../../server/identity/store'
import { pkceChallenge, sha256Hex } from '../../../../server/utils/auth/crypto'
import { safeNext } from '../../../../server/utils/auth/flow'
import { SESSION_COOKIE, startPersonSession } from '../../../../server/utils/auth/sessions'

// The provider's HTTP routes and registered apps (#233, ADR-0016), through
// the real handlers and the Workers pool's D1. Made-up people, addresses,
// apps and keys only.
const ORIGIN = 'https://preview.kinmeet.org.uk'
const REDIRECT = 'https://app.example.org/auth/callback'
const OTHER = 'https://app-test.example.org/auth/callback'
const VERIFIER = 'test-verifier-0123456789-abcdefghijklmnopqrstuvwxyz'
const ACTOR = 'person:test-chair'
const TEST_DATA_KEY = `v1.${btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))}`
const TEST_BLIND_INDEX_KEY = 'made-up blind index key for tests, 32 chars or more'

let store: IdentityStore
const now = () => Math.floor(Date.now() / 1000)

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const built = await identityStoreFromEnv({
    DB: env.DB,
    DATA_KEY: TEST_DATA_KEY,
    BLIND_INDEX_KEY: TEST_BLIND_INDEX_KEY,
  })
  if (!built) throw new Error('test keys refused')
  store = built
  await env.DB.batch([
    env.DB.prepare('DELETE FROM oidc_refresh_tokens'),
    env.DB.prepare('DELETE FROM oidc_authorization_codes'),
    env.DB.prepare('DELETE FROM oidc_clients'),
    env.DB.prepare('DELETE FROM oidc_signing_keys'),
    env.DB.prepare('DELETE FROM sessions'),
    env.DB.prepare('DELETE FROM role_assignments'),
    env.DB.prepare('DELETE FROM group_members'),
    env.DB.prepare('DELETE FROM group_subgroups'),
    env.DB.prepare('DELETE FROM groups'),
    env.DB.prepare('DELETE FROM people'),
  ])
})

afterEach(() => vi.restoreAllMocks())

function app() {
  const router = createRouter()
  const routes: [string, string, EventHandler][] = [
    ['get', '/.well-known/openid-configuration', discoveryRoute],
    ['get', '/oauth/jwks', jwksRoute],
    ['get', '/oauth/authorize', authorizeRoute],
    ['post', '/oauth/token', tokenRoute],
    ['options', '/oauth/token', tokenPreflight],
    ['post', '/oauth/revoke', revokeRoute],
    ['use', '/oauth/userinfo', userinfoRoute],
    ['get', '/api/admin/apps', listApps],
    ['post', '/api/admin/apps', registerApp],
    ['post', '/api/admin/apps/:id/rotate', rotateApp],
    ['post', '/api/admin/apps/:id/remove', removeApp],
    ['post', '/api/admin/apps/:id/redirects', appRedirects],
    ['post', '/api/admin/apps/:id/access', appAccess],
    ['post', '/api/admin/apps/:id/switch', switchApp],
    ['get', '/api/admin/apps/:id/changes', appChanges],
  ]
  for (const [method, path, handler] of routes)
    (router[method as 'get'] as (path: string, handler: EventHandler) => void)(path, handler)
  const instance = createApp()
  instance.use(securityHeaders)
  instance.use(adminSignIn)
  instance.use(router)
  return toWebHandler(instance)
}

function routeEnv(extra: Record<string, unknown> = {}) {
  return {
    DB: env.DB,
    SITE_ORIGIN: ORIGIN,
    KINMEET_ENV: 'staging',
    DATA_KEY: TEST_DATA_KEY,
    BLIND_INDEX_KEY: TEST_BLIND_INDEX_KEY,
    ...extra,
  }
}

async function call(
  path: string,
  init: RequestInit & { cookie?: string; extraEnv?: Record<string, unknown> } = {},
) {
  const headers = new Headers(init.headers)
  if (init.cookie) headers.set('Cookie', `${SESSION_COOKIE}=${init.cookie}`)
  return app()(new Request(`${ORIGIN}${path}`, { ...init, headers, redirect: 'manual' }), {
    cloudflare: { env: routeEnv(init.extraEnv) },
  })
}

/** An active managed account with the given roles, signed in on the platform. */
async function signedInPerson(
  mailbox = 'test.organiser',
  roles: string[] = ['central_team'],
  at = now(),
) {
  const id = await invitePerson(
    store,
    { kind: 'managed', callName: 'Test Organiser', mailbox, domain: 'example.org' },
    ACTOR,
  )
  await recordSignIn(store, id, at - 60)
  for (const role of roles) await grantRoleToPerson(store, id, { role }, ACTOR, at - 60)
  const { token } = await startPersonSession(env.DB, { personId: id, kind: 'managed', now: at })
  return { id, token }
}

async function client(options: { confidential?: boolean; allowedRoles?: string[] } = {}) {
  const registered = await registerClient(
    store,
    {
      name: 'Sample App',
      redirectUris: [REDIRECT],
      confidential: options.confidential ?? true,
      allowedRoles: options.allowedRoles ?? [],
    },
    ACTOR,
  )
  return registered
}

async function authorizeQuery(clientId: string, extra: Record<string, string> = {}) {
  return new URLSearchParams({
    client_id: clientId,
    redirect_uri: REDIRECT,
    response_type: 'code',
    scope: 'openid profile email',
    code_challenge: await pkceChallenge(VERIFIER),
    code_challenge_method: 'S256',
    state: 'test-state',
    nonce: 'test-nonce',
    ...extra,
  })
}

function basic(clientId: string, secret: string) {
  return `Basic ${btoa(`${encodeURIComponent(clientId)}:${encodeURIComponent(secret)}`)}`
}

function form(body: Record<string, string>, auth?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' }
  if (auth) headers.Authorization = auth
  return { method: 'POST', headers, body: new URLSearchParams(body).toString() }
}

async function codeFor(clientId: string, token: string, extra: Record<string, string> = {}) {
  const response = await call(`/oauth/authorize?${await authorizeQuery(clientId, extra)}`, {
    cookie: token,
  })
  expect(response.status).toBe(302)
  const location = new URL(response.headers.get('Location')!)
  expect(`${location.origin}${location.pathname}`).toBe(REDIRECT)
  return location.searchParams
}

describe('discovery and keys', () => {
  it('publishes the discovery document for this site, readable from any origin', async () => {
    const response = await call('/.well-known/openid-configuration')
    expect(response.status).toBe(200)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*')
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=300')
    // The strict policy stays on every answer.
    expect(response.headers.get('Content-Security-Policy')).toContain("default-src 'self'")
    const document = (await response.json()) as Record<string, unknown>
    expect(document).toMatchObject({
      issuer: ORIGIN,
      authorization_endpoint: `${ORIGIN}/oauth/authorize`,
      token_endpoint: `${ORIGIN}/oauth/token`,
      userinfo_endpoint: `${ORIGIN}/oauth/userinfo`,
      jwks_uri: `${ORIGIN}/oauth/jwks`,
      revocation_endpoint: `${ORIGIN}/oauth/revoke`,
      code_challenge_methods_supported: ['S256'],
      id_token_signing_alg_values_supported: ['ES256'],
    })
  })

  it('uses only the configured site as the issuer, never another host', async () => {
    const response = await app()(
      new Request('https://elsewhere.example.com/.well-known/openid-configuration'),
      {
        cloudflare: { env: routeEnv() },
      },
    )
    expect(response.status).toBe(503)
  })

  it('publishes public keys only, making the first key on first use', async () => {
    const response = await call('/oauth/jwks')
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toContain('application/jwk-set+json')
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*')
    const { keys } = (await response.json()) as { keys: Record<string, unknown>[] }
    expect(keys).toHaveLength(1)
    expect(keys[0]).toMatchObject({ kty: 'EC', crv: 'P-256', alg: 'ES256', use: 'sig' })
    expect(keys[0]).not.toHaveProperty('d')
    // Asking again does not make another.
    const again = (await (await call('/oauth/jwks')).json()) as { keys: unknown[] }
    expect(again.keys).toEqual(keys)
  })

  it('answers 503, signing nothing, without the data key', async () => {
    const response = await call('/oauth/jwks', { extraEnv: { DATA_KEY: undefined } })
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ error: 'temporarily_unavailable' })
  })
})

describe('the whole sign-in to an app', () => {
  it('goes from authorisation with PKCE to tokens, userinfo, rotation, reuse and revocation', async () => {
    const { id, token } = await signedInPerson()
    const { clientId, clientSecret } = await client()
    const auth = basic(clientId, clientSecret!)

    // 1. Authorise: back to the app with a code, its state and our issuer.
    const params = await codeFor(clientId, token)
    expect(params.get('state')).toBe('test-state')
    expect(params.get('iss')).toBe(ORIGIN)
    const code = params.get('code')!
    expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/)

    // 2. Exchange it, with the verifier.
    const exchanged = await call(
      '/oauth/token',
      form(
        { grant_type: 'authorization_code', code, code_verifier: VERIFIER, redirect_uri: REDIRECT },
        auth,
      ),
    )
    expect(exchanged.status).toBe(200)
    expect(exchanged.headers.get('Cache-Control')).toBe('no-store')
    expect(exchanged.headers.get('Access-Control-Allow-Origin')).toBe('*')
    const tokens = (await exchanged.json()) as Record<string, string>
    expect(tokens.token_type).toBe('Bearer')
    const jwks = (await (await call('/oauth/jwks')).json()) as { keys: JsonWebKey[] }
    const idToken = await verifyJwt(tokens.id_token!, async () =>
      crypto.subtle.importKey('jwk', jwks.keys[0]!, { name: 'ECDSA', namedCurve: 'P-256' }, false, [
        'verify',
      ]),
    )
    expect(idToken?.payload).toMatchObject({
      iss: ORIGIN,
      sub: id,
      aud: clientId,
      nonce: 'test-nonce',
      email: 'test.organiser@example.org',
      name: 'Test Organiser',
      roles: ['central_team'],
    })

    // The code works once only.
    const replay = await call(
      '/oauth/token',
      form(
        { grant_type: 'authorization_code', code, code_verifier: VERIFIER, redirect_uri: REDIRECT },
        auth,
      ),
    )
    expect(replay.status).toBe(400)
    expect(await replay.json()).toMatchObject({ error: 'invalid_grant' })

    // 3. UserInfo with the access token.
    const info = await call('/oauth/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    })
    expect(info.status).toBe(200)
    expect(await info.json()).toEqual({
      sub: id,
      email: 'test.organiser@example.org',
      email_verified: true,
      name: 'Test Organiser',
      roles: ['central_team'],
      group_roles: [],
    })

    // The code replay above ended that family, so start again for the refresh steps.
    const second = (await codeFor(clientId, token)).get('code')!
    const fresh = (await (
      await call(
        '/oauth/token',
        form(
          {
            grant_type: 'authorization_code',
            code: second,
            code_verifier: VERIFIER,
            redirect_uri: REDIRECT,
          },
          auth,
        ),
      )
    ).json()) as Record<string, string>

    // 4. Refresh: a new refresh token each time.
    const rotated = await call(
      '/oauth/token',
      form({ grant_type: 'refresh_token', refresh_token: fresh.refresh_token! }, auth),
    )
    expect(rotated.status).toBe(200)
    const next = (await rotated.json()) as Record<string, string>
    expect(next.refresh_token).not.toBe(fresh.refresh_token)

    // 5. Reuse of the old one ends the whole family, the newest token included.
    const reused = await call(
      '/oauth/token',
      form({ grant_type: 'refresh_token', refresh_token: fresh.refresh_token! }, auth),
    )
    expect(reused.status).toBe(400)
    expect(await reused.json()).toMatchObject({ error: 'invalid_grant' })
    const afterReuse = await call(
      '/oauth/token',
      form({ grant_type: 'refresh_token', refresh_token: next.refresh_token! }, auth),
    )
    expect(afterReuse.status).toBe(400)

    // 6. Revoke: the refresh token stops working.
    const third = (await codeFor(clientId, token)).get('code')!
    const last = (await (
      await call(
        '/oauth/token',
        form(
          {
            grant_type: 'authorization_code',
            code: third,
            code_verifier: VERIFIER,
            redirect_uri: REDIRECT,
          },
          auth,
        ),
      )
    ).json()) as Record<string, string>
    const revoked = await call('/oauth/revoke', form({ token: last.refresh_token! }, auth))
    expect(revoked.status).toBe(200)
    const afterRevoke = await call(
      '/oauth/token',
      form({ grant_type: 'refresh_token', refresh_token: last.refresh_token! }, auth),
    )
    expect(afterRevoke.status).toBe(400)
    // An unknown token is answered the same way.
    const unknown = await call('/oauth/revoke', form({ token: 'kmrt_not-a-real-token' }, auth))
    expect(unknown.status).toBe(200)
  })

  it('lets a public client in with PKCE alone, and the secret in the form for a confidential one', async () => {
    const { token } = await signedInPerson()
    const publicApp = await client({ confidential: false })
    const code = (await codeFor(publicApp.clientId, token)).get('code')!
    const exchanged = await call(
      '/oauth/token',
      form({
        grant_type: 'authorization_code',
        client_id: publicApp.clientId,
        code,
        code_verifier: VERIFIER,
        redirect_uri: REDIRECT,
      }),
    )
    expect(exchanged.status).toBe(200)

    const secretApp = await client()
    const secretCode = (await codeFor(secretApp.clientId, token)).get('code')!
    const posted = await call(
      '/oauth/token',
      form({
        grant_type: 'authorization_code',
        client_id: secretApp.clientId,
        client_secret: secretApp.clientSecret!,
        code: secretCode,
        code_verifier: VERIFIER,
        redirect_uri: REDIRECT,
      }),
    )
    expect(posted.status).toBe(200)
  })

  it('answers a browser preflight on the token endpoint', async () => {
    const response = await call('/oauth/token', { method: 'OPTIONS' })
    expect(response.status).toBe(204)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*')
    expect(response.headers.get('Access-Control-Allow-Methods')).toBe('POST')
  })

  it('takes a cross-site POST to the token endpoint: the admin guard does not apply', async () => {
    const { token } = await signedInPerson()
    const { clientId, clientSecret } = await client()
    const code = (await codeFor(clientId, token)).get('code')!
    const request = form(
      { grant_type: 'authorization_code', code, code_verifier: VERIFIER, redirect_uri: REDIRECT },
      basic(clientId, clientSecret!),
    )
    const response = await call('/oauth/token', {
      ...request,
      headers: {
        ...request.headers,
        Origin: 'https://app.example.org',
        'Sec-Fetch-Site': 'cross-site',
      },
    })
    expect(response.status).toBe(200)
  })
})

describe('refusals at the token endpoint', () => {
  it('refuses a wrong secret, a wrong verifier, a JSON body and an unknown grant', async () => {
    const { token } = await signedInPerson()
    const { clientId, clientSecret } = await client()
    const code = (await codeFor(clientId, token)).get('code')!

    const wrongSecret = await call(
      '/oauth/token',
      form(
        { grant_type: 'authorization_code', code, code_verifier: VERIFIER, redirect_uri: REDIRECT },
        basic(clientId, 'kmcs_not-the-secret'),
      ),
    )
    expect(wrongSecret.status).toBe(401)
    expect(wrongSecret.headers.get('WWW-Authenticate')).toContain('Basic')
    expect(await wrongSecret.json()).toMatchObject({ error: 'invalid_client' })

    const auth = basic(clientId, clientSecret!)
    const wrongVerifier = await call(
      '/oauth/token',
      form(
        {
          grant_type: 'authorization_code',
          code,
          code_verifier: 'another-verifier-0123456789-abcdefghijklmnopqrstuvwxyz',
          redirect_uri: REDIRECT,
        },
        auth,
      ),
    )
    expect(wrongVerifier.status).toBe(400)
    expect(await wrongVerifier.json()).toMatchObject({ error: 'invalid_grant' })

    const json = await call('/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: auth },
      body: JSON.stringify({ grant_type: 'authorization_code' }),
    })
    expect(json.status).toBe(400)
    expect(await json.json()).toMatchObject({ error: 'invalid_request' })

    const grant = await call('/oauth/token', form({ grant_type: 'password' }, auth))
    expect(grant.status).toBe(400)
    expect(await grant.json()).toMatchObject({ error: 'unsupported_grant_type' })
  })

  it('ends a refresh once the person is suspended', async () => {
    const { id, token } = await signedInPerson()
    const { clientId, clientSecret } = await client()
    const auth = basic(clientId, clientSecret!)
    const code = (await codeFor(clientId, token)).get('code')!
    const tokens = (await (
      await call(
        '/oauth/token',
        form(
          {
            grant_type: 'authorization_code',
            code,
            code_verifier: VERIFIER,
            redirect_uri: REDIRECT,
          },
          auth,
        ),
      )
    ).json()) as Record<string, string>
    await suspendPerson(store, id)
    const refresh = await call(
      '/oauth/token',
      form({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token! }, auth),
    )
    expect(refresh.status).toBe(400)
    expect(await refresh.json()).toMatchObject({ error: 'invalid_grant' })
    const info = await call('/oauth/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    })
    expect(info.status).toBe(401)
    expect(info.headers.get('WWW-Authenticate')).toBe('Bearer error="invalid_token"')
  })

  it('stops UserInfo once the person no longer holds a role the app is for', async () => {
    const { id, token } = await signedInPerson('test.organiser', ['central_team', 'secretary'])
    const { clientId, clientSecret } = await client({ allowedRoles: ['secretary'] })
    const code = (await codeFor(clientId, token)).get('code')!
    const tokens = (await (
      await call(
        '/oauth/token',
        form(
          {
            grant_type: 'authorization_code',
            code,
            code_verifier: VERIFIER,
            redirect_uri: REDIRECT,
          },
          basic(clientId, clientSecret!),
        ),
      )
    ).json()) as Record<string, string>
    const bearer = { headers: { Authorization: `Bearer ${tokens.access_token}` } }
    expect((await call('/oauth/userinfo', bearer)).status).toBe(200)
    const assignment = await env.DB.prepare(
      `SELECT id FROM role_assignments WHERE person_id = ? AND role = 'secretary'`,
    )
      .bind(id)
      .first<{ id: string }>()
    await endRole(store, assignment!.id, ACTOR)
    const after = await call('/oauth/userinfo', bearer)
    expect(after.status).toBe(401)
    expect(after.headers.get('WWW-Authenticate')).toBe('Bearer error="invalid_token"')
  })

  it("lets a client revoke only its own tokens, and ignores another client's", async () => {
    const { token } = await signedInPerson()
    const first = await client()
    const second = await client()
    const firstAuth = basic(first.clientId, first.clientSecret!)
    const code = (await codeFor(first.clientId, token)).get('code')!
    const tokens = (await (
      await call(
        '/oauth/token',
        form(
          {
            grant_type: 'authorization_code',
            code,
            code_verifier: VERIFIER,
            redirect_uri: REDIRECT,
          },
          firstAuth,
        ),
      )
    ).json()) as Record<string, string>
    const revoked = await call(
      '/oauth/revoke',
      form({ token: tokens.refresh_token! }, basic(second.clientId, second.clientSecret!)),
    )
    // The same answer as for any unknown token, so it tells the other client nothing.
    expect(revoked.status).toBe(200)
    const refresh = await call(
      '/oauth/token',
      form({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token! }, firstAuth),
    )
    expect(refresh.status).toBe(200)
  })

  it('refuses a client_id in the form that differs from the Authorization header', async () => {
    const first = await client()
    const second = await client()
    const response = await call(
      '/oauth/token',
      form(
        { grant_type: 'refresh_token', refresh_token: 'kmrt_test', client_id: second.clientId },
        basic(first.clientId, first.clientSecret!),
      ),
    )
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({
      error: 'invalid_request',
      error_description: 'client_id does not match the Authorization header',
    })
  })

  it('reads the Basic and Bearer schemes in any case (RFC 7235)', async () => {
    const { token } = await signedInPerson()
    const { clientId, clientSecret } = await client()
    const code = (await codeFor(clientId, token)).get('code')!
    const exchanged = await call(
      '/oauth/token',
      form(
        { grant_type: 'authorization_code', code, code_verifier: VERIFIER, redirect_uri: REDIRECT },
        basic(clientId, clientSecret!).replace('Basic', 'basic'),
      ),
    )
    expect(exchanged.status).toBe(200)
    const tokens = (await exchanged.json()) as Record<string, string>
    const info = await call('/oauth/userinfo', {
      headers: { Authorization: `BEARER ${tokens.access_token}` },
    })
    expect(info.status).toBe(200)
  })

  it('refuses UserInfo without a bearer token, or with a token that is not ours', async () => {
    const missing = await call('/oauth/userinfo')
    expect(missing.status).toBe(401)
    expect(missing.headers.get('WWW-Authenticate')).toBe('Bearer error="invalid_request"')
    const forged = await call('/oauth/userinfo', {
      headers: { Authorization: 'Bearer not.a.token' },
    })
    expect(forged.status).toBe(401)
  })
})

describe('the authorisation endpoint', () => {
  it('sends someone signed out to sign in, and back here afterwards', async () => {
    const { clientId } = await client()
    const query = await authorizeQuery(clientId)
    const response = await call(`/oauth/authorize?${query}`)
    expect(response.status).toBe(302)
    const location = new URL(response.headers.get('Location')!, ORIGIN)
    expect(location.pathname).toBe('/sign-in')
    const next = location.searchParams.get('next')!
    expect(next).toBe(`/oauth/authorize?${query}`)
    // The sign-in routes accept it as somewhere to come back to.
    expect(safeNext(next)).toBe(next)
  })

  it('tells the app login_required for prompt=none when nobody is signed in', async () => {
    const { clientId } = await client()
    const response = await call(
      `/oauth/authorize?${await authorizeQuery(clientId, { prompt: 'none' })}`,
    )
    const location = new URL(response.headers.get('Location')!)
    expect(`${location.origin}${location.pathname}`).toBe(REDIRECT)
    expect(location.searchParams.get('error')).toBe('login_required')
    expect(location.searchParams.get('state')).toBe('test-state')
    expect(location.searchParams.has('code')).toBe(false)
  })

  it('asks for a fresh passkey for prompt=login and for a sign-in older than max_age', async () => {
    const { token } = await signedInPerson('test.organiser', ['central_team'], now() - 600)
    const { clientId } = await client()
    for (const extra of [{ prompt: 'login' }, { max_age: '60' }]) {
      const response = await call(`/oauth/authorize?${await authorizeQuery(clientId, extra)}`, {
        cookie: token,
      })
      expect(response.status).toBe(302)
      const location = new URL(response.headers.get('Location')!, ORIGIN)
      expect(location.pathname).toBe('/passkey/confirm')
      // Back without what asked for it, so it can't loop.
      const next = new URL(location.searchParams.get('next')!, ORIGIN)
      expect(next.pathname).toBe('/oauth/authorize')
      expect(next.searchParams.has('prompt')).toBe(false)
      expect(next.searchParams.has('max_age')).toBe(false)
      expect(next.searchParams.get('client_id')).toBe(clientId)
    }
    // Within max_age, a code straight away.
    const params = await codeFor(clientId, token, { max_age: '3600' })
    expect(params.get('code')).toBeTruthy()
  })

  it('shows the blocked page, never the app, for an unknown app or an unregistered address', async () => {
    const { token } = await signedInPerson()
    const { clientId } = await client()
    const unknown = await call(
      `/oauth/authorize?${await authorizeQuery('kmc_AAAAAAAAAAAAAAAAAAAAAA')}`,
      { cookie: token },
    )
    expect(unknown.headers.get('Location')).toBe('/oauth/blocked?reason=unknown_client')
    const elsewhere = await call(
      `/oauth/authorize?${await authorizeQuery(clientId, { redirect_uri: 'https://attacker.example.com/cb' })}`,
      { cookie: token },
    )
    expect(elsewhere.headers.get('Location')).toBe('/oauth/blocked?reason=bad_redirect')
    const twice = await call(
      `/oauth/authorize?${await authorizeQuery(clientId)}&client_id=${clientId}`,
      { cookie: token },
    )
    expect(twice.headers.get('Location')).toBe('/oauth/blocked?reason=unknown_client')
  })

  it('sends other errors back to the app with state and issuer', async () => {
    const { token } = await signedInPerson()
    const { clientId } = await client()
    const query = await authorizeQuery(clientId, { code_challenge_method: 'plain' })
    const response = await call(`/oauth/authorize?${query}`, { cookie: token })
    const location = new URL(response.headers.get('Location')!)
    expect(`${location.origin}${location.pathname}`).toBe(REDIRECT)
    expect(location.searchParams.get('error')).toBe('invalid_request')
    expect(location.searchParams.get('iss')).toBe(ORIGIN)
  })

  it('blocks someone the app is not for, and lets in someone it is', async () => {
    const { token } = await signedInPerson('test.organiser', ['central_team'])
    const { clientId } = await client({ allowedRoles: ['secretary'] })
    const response = await call(`/oauth/authorize?${await authorizeQuery(clientId)}`, {
      cookie: token,
    })
    const location = new URL(response.headers.get('Location')!, ORIGIN)
    expect(location.pathname).toBe('/oauth/blocked')
    expect(location.searchParams.get('reason')).toBe('client_not_allowed')
    expect(safeNext(location.searchParams.get('retry'))).toBe(location.searchParams.get('retry'))
    expect(
      await env.DB.prepare('SELECT count(*) AS n FROM oidc_authorization_codes').first('n'),
    ).toBe(0)

    const silent = await call(
      `/oauth/authorize?${await authorizeQuery(clientId, { prompt: 'none' })}`,
      { cookie: token },
    )
    expect(new URL(silent.headers.get('Location')!).searchParams.get('error')).toBe('access_denied')

    const other = await signedInPerson('test.secretary', ['secretary'])
    expect((await codeFor(clientId, other.token)).get('code')).toBeTruthy()
  })

  it('lets in the members of an allowed group, and those of a group inside it', async () => {
    const team = await createGroup(
      store,
      { kind: 'team', slug: 'sample-team', name: 'Sample Team' },
      ACTOR,
    )
    const registered = await registerClient(
      store,
      { name: 'Sample App', redirectUris: [REDIRECT], confidential: false, allowedGroups: [team] },
      ACTOR,
    )
    const { id, token } = await signedInPerson()
    const before = await call(`/oauth/authorize?${await authorizeQuery(registered.clientId)}`, {
      cookie: token,
    })
    expect(before.headers.get('Location')).toContain('reason=client_not_allowed')
    await setMember(store, team, id, 'member', ACTOR, { roleGrant: true })
    expect((await codeFor(registered.clientId, token)).get('code')).toBeTruthy()
  })
})

describe('registered apps in the admin', () => {
  async function admin(roles: string[] = ['chair'], fresh = true) {
    const at = fresh ? now() : now() - 3600
    const { token } = await signedInPerson('test.chair', roles, at)
    return token
  }
  const post = (path: string, cookie: string, body?: unknown) =>
    call(path, {
      method: 'POST',
      cookie,
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  const newApp = {
    name: 'Sample Mail',
    redirectUris: [REDIRECT],
    confidential: true,
    allowedRoles: ['central_team'],
    allowedGroups: [],
  }

  it('refuses anyone without the permission, to see or to change', async () => {
    const cookie = await admin(['central_team'])
    expect((await call('/api/admin/apps', { cookie })).status).toBe(403)
    const refused = await post('/api/admin/apps', cookie, newApp)
    expect(refused.status).toBe(403)
    expect(await env.DB.prepare('SELECT count(*) AS n FROM oidc_clients').first('n')).toBe(0)

    // Re-keying and removing someone else's app are refused too, with a fresh passkey,
    // and leave the app, its secret and the audit log as they were.
    const { id, clientId } = await client()
    const before = await findClient(store, clientId)
    expect((await post(`/api/admin/apps/${id}/rotate`, cookie)).status).toBe(403)
    expect((await post(`/api/admin/apps/${id}/remove`, cookie)).status).toBe(403)
    expect(
      (await post(`/api/admin/apps/${id}/redirects`, cookie, { redirectUris: [OTHER] })).status,
    ).toBe(403)
    expect(
      (await post(`/api/admin/apps/${id}/access`, cookie, { allowedRoles: [], allowedGroups: [] }))
        .status,
    ).toBe(403)
    expect((await post(`/api/admin/apps/${id}/switch`, cookie, { on: false })).status).toBe(403)
    expect((await call(`/api/admin/apps/${id}/changes`, { cookie })).status).toBe(403)
    expect(await findClient(store, clientId)).toEqual(before)
    const audited = await env.DB.prepare('SELECT count(*) AS n FROM audit_log WHERE target_id = ?')
      .bind(id)
      .first('n')
    expect(audited).toBe(0)
  })

  it('refuses a signed-out visitor and a POST from another site', async () => {
    expect((await call('/api/admin/apps')).status).toBe(401)
    const cookie = await admin()
    const cross = await call('/api/admin/apps', {
      method: 'POST',
      cookie,
      headers: { Origin: 'https://attacker.example.com', 'Content-Type': 'application/json' },
      body: JSON.stringify(newApp),
    })
    expect(cross.status).toBe(403)
  })

  it('needs a fresh passkey to register, re-key or remove, but not to list', async () => {
    const cookie = await admin(['chair'], false)
    const refused = await post('/api/admin/apps', cookie, newApp)
    expect(refused.status).toBe(403)
    expect(await refused.json()).toMatchObject({ data: { error: 'step_up_required' } })
    const { id, clientId } = await client()
    const bodies: Record<string, unknown> = {
      redirects: { redirectUris: [OTHER] },
      access: { allowedRoles: ['trustee'], allowedGroups: [] },
      switch: { on: false },
    }
    for (const action of ['rotate', 'remove', 'redirects', 'access', 'switch']) {
      const stale = await post(`/api/admin/apps/${id}/${action}`, cookie, bodies[action])
      expect(stale.status).toBe(403)
      expect(await stale.json()).toMatchObject({ data: { error: 'step_up_required' } })
    }
    expect(await findClient(store, clientId)).toMatchObject({
      redirectUris: JSON.stringify([REDIRECT]),
      allowedRoles: '[]',
      disabled: false,
    })
    expect((await call('/api/admin/apps', { cookie })).status).toBe(200)
    expect((await call(`/api/admin/apps/${id}/changes`, { cookie })).status).toBe(200)
  })

  it('undoes the change when its audit entry is refused', async () => {
    // An action the audit log does not allow stands in for a refused entry.
    const refusedEntry = () => [
      env.DB.prepare(
        `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
         VALUES ('test-entry', 1, 'person:test', 'not_an_action', 'oidc_clients', 'x', 2)`,
      ),
    ]
    await expect(
      registerClient(
        store,
        { name: 'Sample App', redirectUris: [REDIRECT], confidential: true },
        ACTOR,
        now(),
        refusedEntry,
      ),
    ).rejects.toThrow()
    expect(await env.DB.prepare('SELECT count(*) AS n FROM oidc_clients').first('n')).toBe(0)

    const { id, clientId } = await client()
    const before = await findClient(store, clientId)
    await expect(rotateClientSecret(store, id, now(), refusedEntry)).rejects.toThrow()
    expect(await findClient(store, clientId)).toEqual(before)
    await expect(removeClient(store, id, refusedEntry)).rejects.toThrow()
    expect(await findClient(store, clientId)).toEqual(before)
    await expect(setRedirectUris(store, id, [OTHER], now(), refusedEntry)).rejects.toThrow()
    await expect(
      setClientAccess(store, id, { allowedRoles: ['trustee'] }, now(), refusedEntry),
    ).rejects.toThrow()
    await expect(setClientDisabled(store, id, true, now(), refusedEntry)).rejects.toThrow()
    expect(await findClient(store, clientId)).toEqual(before)
  })

  it('registers a new app switched off, so nobody can sign in to it yet', async () => {
    const cookie = await admin()
    const made = await post('/api/admin/apps', cookie, newApp)
    const { clientId } = (await made.json()) as Record<string, string>
    expect((await findClient(store, clientId))?.disabled).toBe(true)
    const listed = (await (await call('/api/admin/apps', { cookie })).json()) as {
      apps: Record<string, unknown>[]
    }
    expect(listed.apps[0]).toMatchObject({ disabled: true })
  })

  it('changes addresses and who may use it, and switches it on and off, each audited', async () => {
    const cookie = await admin()
    const group = await createGroup(
      store,
      { kind: 'local_group', slug: 'sample-group', name: 'Sample Group' },
      ACTOR,
    )
    const { id, clientId } = await client()

    const moved = await post(`/api/admin/apps/${id}/redirects`, cookie, {
      redirectUris: [REDIRECT, OTHER],
    })
    expect(moved.status).toBe(200)
    const opened = await post(`/api/admin/apps/${id}/access`, cookie, {
      allowedRoles: ['trustee', 'central_team'],
      allowedGroups: [group],
    })
    expect(opened.status).toBe(200)
    expect((await post(`/api/admin/apps/${id}/switch`, cookie, { on: false })).status).toBe(200)
    expect(await findClient(store, clientId)).toMatchObject({
      redirectUris: JSON.stringify([REDIRECT, OTHER]),
      allowedRoles: JSON.stringify(['trustee', 'central_team']),
      allowedGroups: JSON.stringify([group]),
      disabled: true,
    })
    expect((await post(`/api/admin/apps/${id}/switch`, cookie, { on: true })).status).toBe(200)
    expect((await findClient(store, clientId))?.disabled).toBe(false)

    const changes = (await (await call(`/api/admin/apps/${id}/changes`, { cookie })).json()) as {
      changes: Record<string, unknown>[]
    }
    expect(changes.changes.map((change) => change.action).sort()).toEqual([
      'change_oidc_client_access',
      'change_oidc_client_redirects',
      'switch_off_oidc_client',
      'switch_on_oidc_client',
    ])
    // What and when only: never who.
    for (const change of changes.changes)
      expect(Object.keys(change).sort()).toEqual(['action', 'at'])
  })

  it('refuses bad addresses, unknown roles, missing groups and missing apps when changing', async () => {
    const cookie = await admin()
    const { id, clientId } = await client()
    const before = await findClient(store, clientId)
    for (const [action, body] of [
      ['redirects', { redirectUris: ['https://*.example.org/cb'] }],
      ['redirects', { redirectUris: ['http://app.example.org/cb'] }],
      ['redirects', { redirectUris: [] }],
      ['access', { allowedRoles: ['owner'], allowedGroups: [] }],
      ['access', { allowedRoles: [], allowedGroups: ['00000000-0000-4000-8000-000000000000'] }],
      ['access', { allowedRoles: [] }],
      ['switch', { on: 'yes' }],
    ] as const) {
      const response = await post(`/api/admin/apps/${id}/${action}`, cookie, body)
      expect(response.status, JSON.stringify(body)).toBe(422)
    }
    expect(await findClient(store, clientId)).toEqual(before)
    const missing = '00000000-0000-4000-8000-000000000001'
    expect((await post(`/api/admin/apps/${missing}/switch`, cookie, { on: false })).status).toBe(
      404,
    )
  })

  it('registers, shows the secret once, re-keys and removes, each one audited', async () => {
    const cookie = await admin()
    const made = await post('/api/admin/apps', cookie, newApp)
    expect(made.status).toBe(201)
    const { id, clientId, clientSecret } = (await made.json()) as Record<string, string>
    expect(clientSecret).toMatch(/^kmcs_/)

    const listed = (await (await call('/api/admin/apps', { cookie })).json()) as {
      apps: Record<string, unknown>[]
    }
    expect(listed.apps).toEqual([
      expect.objectContaining({
        id,
        clientId,
        name: 'Sample Mail',
        redirectUris: [REDIRECT],
        confidential: true,
        secretPrefix: clientSecret!.slice(0, 10),
        allowedRoles: ['central_team'],
        allowedGroups: [],
      }),
    ])
    expect(JSON.stringify(listed)).not.toContain(clientSecret)
    expect(JSON.stringify(listed)).not.toContain(await sha256Hex(clientSecret!))

    const rotated = await post(`/api/admin/apps/${id}/rotate`, cookie)
    expect(rotated.status).toBe(200)
    const { clientSecret: newSecret } = (await rotated.json()) as Record<string, string>
    expect(newSecret).not.toBe(clientSecret)
    const row = await findClient(store, clientId)
    expect(row?.clientSecretHash).toBe(await sha256Hex(newSecret!))

    expect((await post(`/api/admin/apps/${id}/remove`, cookie)).status).toBe(200)
    expect(await findClient(store, clientId)).toBeNull()
    expect((await post(`/api/admin/apps/${id}/remove`, cookie)).status).toBe(404)

    // Entries can't be deleted before their time, so only this app's are read.
    const { results } = await env.DB.prepare(
      `SELECT actor, action, target_table, target_id FROM audit_log
       WHERE target_table = 'oidc_clients' AND target_id = ? ORDER BY action`,
    )
      .bind(id)
      .all()
    expect(results).toEqual([
      {
        actor: expect.stringMatching(/^person:/),
        action: 'register_oidc_client',
        target_table: 'oidc_clients',
        target_id: id,
      },
      {
        actor: expect.stringMatching(/^person:/),
        action: 'remove_oidc_client',
        target_table: 'oidc_clients',
        target_id: id,
      },
      {
        actor: expect.stringMatching(/^person:/),
        action: 'rotate_oidc_client_secret',
        target_table: 'oidc_clients',
        target_id: id,
      },
    ])
  })

  it('refuses wildcard or plain-http addresses, unknown roles and missing groups', async () => {
    const cookie = await admin()
    for (const body of [
      { ...newApp, redirectUris: ['https://*.example.org/cb'] },
      { ...newApp, redirectUris: ['http://app.example.org/cb'] },
      { ...newApp, allowedRoles: ['owner'] },
      { ...newApp, allowedGroups: ['00000000-0000-4000-8000-000000000000'] },
      { ...newApp, name: '' },
      { ...newApp, extra: true },
    ]) {
      const response = await post('/api/admin/apps', cookie, body)
      expect(response.status, JSON.stringify(body)).toBe(422)
    }
    expect(await env.DB.prepare('SELECT count(*) AS n FROM oidc_clients').first('n')).toBe(0)
  })

  /** Signs the made-up organiser in to the app and exchanges the code for tokens. */
  async function tokensFor(clientId: string, auth: string) {
    const { token } = await signedInPerson()
    const code = (await codeFor(clientId, token)).get('code')!
    const response = await call(
      '/oauth/token',
      form(
        { grant_type: 'authorization_code', code, code_verifier: VERIFIER, redirect_uri: REDIRECT },
        auth,
      ),
    )
    expect(response.status).toBe(200)
    return (await response.json()) as Record<string, string>
  }
  const refresh = (refreshToken: string, auth: string) =>
    call('/oauth/token', form({ grant_type: 'refresh_token', refresh_token: refreshToken }, auth))

  it('refuses the next refresh once access is narrowed past someone, and keeps refusing', async () => {
    const cookie = await admin()
    const { id, clientId, clientSecret } = await client()
    const auth = basic(clientId, clientSecret!)
    const tokens = await tokensFor(clientId, auth)
    const narrowed = await post(`/api/admin/apps/${id}/access`, cookie, {
      allowedRoles: ['treasurer'],
      allowedGroups: [],
    })
    expect(narrowed.status).toBe(200)
    const refused = await refresh(tokens.refresh_token!, auth)
    expect(refused.status).toBe(400)
    expect(await refused.json()).toMatchObject({
      error: 'invalid_grant',
      error_description: 'client_not_allowed',
    })
    // Widening it again does not bring the ended refresh family back.
    await post(`/api/admin/apps/${id}/access`, cookie, { allowedRoles: [], allowedGroups: [] })
    expect((await refresh(tokens.refresh_token!, auth)).status).not.toBe(200)
  })

  it('ends the refresh tokens of an app when it is switched off, so switching on brings none back', async () => {
    const cookie = await admin()
    const { id, clientId, clientSecret } = await client()
    const auth = basic(clientId, clientSecret!)
    const tokens = await tokensFor(clientId, auth)
    expect((await post(`/api/admin/apps/${id}/switch`, cookie, { on: false })).status).toBe(200)
    // A switched-off app can't even authenticate.
    expect((await refresh(tokens.refresh_token!, auth)).status).toBe(401)
    const left = await env.DB.prepare(
      'SELECT count(*) AS n FROM oidc_refresh_tokens WHERE client_id = ?',
    )
      .bind(id)
      .first('n')
    expect(left).toBe(0)
    expect((await post(`/api/admin/apps/${id}/switch`, cookie, { on: true })).status).toBe(200)
    expect((await refresh(tokens.refresh_token!, auth)).status).not.toBe(200)
  })

  it('refuses a code sent to a redirect URI that has since been removed', async () => {
    const cookie = await admin()
    const { id, clientId, clientSecret } = await client()
    const auth = basic(clientId, clientSecret!)
    const { token } = await signedInPerson()
    const code = (await codeFor(clientId, token)).get('code')!
    const changed = await post(`/api/admin/apps/${id}/redirects`, cookie, { redirectUris: [OTHER] })
    expect(changed.status).toBe(200)
    const exchanged = await call(
      '/oauth/token',
      form(
        { grant_type: 'authorization_code', code, code_verifier: VERIFIER, redirect_uri: REDIRECT },
        auth,
      ),
    )
    expect(exchanged.status).toBe(400)
    expect(await exchanged.json()).toMatchObject({
      error: 'invalid_grant',
      error_description: 'redirect_uri is no longer registered',
    })
  })

  it('has no secret to re-key on a public app', async () => {
    const cookie = await admin()
    const { id } = await client({ confidential: false })
    const response = await post(`/api/admin/apps/${id}/rotate`, cookie)
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({ data: { error: 'client_is_public' } })
  })
})

describe('coming back to an app after signing in', () => {
  it('accepts the authorisation endpoint with a plain query, and nothing else outside admin', () => {
    const next = '/oauth/authorize?client_id=kmc_x&redirect_uri=https%3A%2F%2Fapp.example.org%2Fcb'
    expect(safeNext(next)).toBe(next)
    for (const value of [
      '/oauth/authorize',
      '/oauth/authorize?',
      '/oauth/authorize?x=1#top',
      '/oauth/authorize?x=<script>',
      '/oauth/authorize?x=//example.com/a b',
      '/oauth/token?x=1',
      '//example.com/oauth/authorize?x=1',
      `/oauth/authorize?x=${'a'.repeat(2100)}`,
    ]) {
      expect(safeNext(value)).toBe('/admin')
    }
  })
})
