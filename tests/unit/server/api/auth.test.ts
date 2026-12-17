import { env } from 'cloudflare:test'
import { createApp, createRouter, toWebHandler, type EventHandler } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import adminSignIn from '../../../../server/middleware/10.admin-sign-in'
import signInHandler from '../../../../server/api/auth/sign-in.get'
import callbackHandler from '../../../../server/api/auth/callback.get'
import signOutHandler from '../../../../server/api/auth/sign-out.post'
import meHandler from '../../../../server/api/admin/me.get'
import { ProviderRefused, clearOidcCaches, verifyIdToken } from '../../../../server/utils/auth/oidc'
import { authConfig } from '../../../../server/utils/auth/config'
import { sha256Hex } from '../../../../server/utils/auth/crypto'
import { RECHECK_SECONDS, SESSION_COOKIE } from '../../../../server/utils/auth/sessions'
import { FLOW_COOKIE, safeNext } from '../../../../server/utils/auth/flow'
import { baseClaims, fakeProvider, type FakeProvider } from '../utils/auth/fake-provider'
import { AUTH_ENV, CLIENT_ID, ISSUER, cookie, signedIn } from '../utils/auth/signed-in'

// Signing in through a made-up Kinmeet mail (#174, ADR-0012): the round
// trip, what the provider's answer must show, the passkey re-check, the
// 15-minute re-check and signing out. Made-up data only.
const ORIGIN = 'https://kinmeet-staging.kinmeet.workers.dev'
let provider: FakeProvider

beforeEach(async () => {
  clearOidcCaches()
  provider = await fakeProvider()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await env.DB.prepare('DELETE FROM sessions').run()
})

afterEach(() => vi.restoreAllMocks())

function app() {
  const router = createRouter()
  const routes: [string, string, EventHandler][] = [
    ['get', '/api/auth/sign-in', signInHandler],
    ['get', '/api/auth/callback', callbackHandler],
    ['post', '/api/auth/sign-out', signOutHandler],
    ['get', '/api/admin/me', meHandler],
  ]
  for (const [method, path, handler] of routes)
    (router[method as 'get'] as (path: string, handler: EventHandler) => void)(path, handler)
  const instance = createApp()
  instance.use(adminSignIn)
  instance.use(router)
  return toWebHandler(instance)
}

async function request(
  path: string,
  {
    method = 'GET',
    cookies = [] as string[],
    origin,
    headers: extra = {},
  }: {
    method?: string
    cookies?: string[]
    origin?: string
    headers?: Record<string, string>
  } = {},
) {
  const headers: Record<string, string> = { ...extra }
  if (cookies.length) headers.Cookie = cookies.join('; ')
  if (origin) headers.Origin = origin
  return app()(new Request(`${ORIGIN}${path}`, { method, headers, redirect: 'manual' }), {
    cloudflare: { env: { DB: env.DB, SITE_ORIGIN: ORIGIN, KINMEET_ENV: 'staging', ...AUTH_ENV } },
  })
}

function setCookie(response: Response, name: string): string | null {
  for (const line of response.headers.getSetCookie()) {
    const [pair] = line.split(';')
    const [key, ...rest] = pair!.split('=')
    if (key === name) return rest.join('=')
  }
  return null
}

/** Starts signing in and returns what the browser carries to the provider and back. */
async function start(query = '') {
  const response = await request(`/api/auth/sign-in${query}`)
  expect(response.status).toBe(302)
  const location = new URL(response.headers.get('Location')!)
  const flow = setCookie(response, FLOW_COOKIE)!
  return { location, flow }
}

/** Finishes the round trip, as the provider would send the browser back. */
async function finish(
  started: { location: URL; flow: string },
  {
    claims = {},
    cookies = [] as string[],
    state,
  }: { claims?: Record<string, unknown>; cookies?: string[]; state?: string } = {},
) {
  provider.claims = baseClaims({ nonce: started.location.searchParams.get('nonce'), ...claims })
  const query = new URLSearchParams({
    code: 'test-code',
    state: state ?? started.location.searchParams.get('state')!,
  })
  return request(`/api/auth/callback?${query}`, {
    cookies: [`${FLOW_COOKIE}=${started.flow}`, ...cookies],
  })
}

const sessionCount = async () =>
  (await env.DB.prepare('SELECT COUNT(*) AS n FROM sessions').first<{ n: number }>())!.n

describe('starting to sign in', () => {
  it('sends the browser to Kinmeet mail with PKCE, state and nonce', async () => {
    const { location, flow } = await start('?next=/admin/forms')
    expect(location.origin + location.pathname).toBe(`${ISSUER}/oauth/authorize`)
    const q = location.searchParams
    expect(q.get('client_id')).toBe(CLIENT_ID)
    expect(q.get('redirect_uri')).toBe(`${ORIGIN}/api/auth/callback`)
    expect(q.get('response_type')).toBe('code')
    expect(q.get('code_challenge_method')).toBe('S256')
    expect(q.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(q.get('state')).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(q.get('nonce')).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(q.get('prompt')).toBeNull()
    // The flow is sealed: nothing in the cookie reads as the state.
    expect(flow).toMatch(/^v1\./)
    expect(flow).not.toContain(q.get('state'))
  })

  it('asks for a fresh sign-in for the passkey re-check', async () => {
    const { location } = await start('?confirm=1')
    expect(location.searchParams.get('prompt')).toBe('login')
    // No max_age: Kinmeet mail keeps it after the sign-in and would ask again for ever. The
    // callback checks auth_time itself.
    expect(location.searchParams.has('max_age')).toBe(false)
  })

  it('answers 503 when sign-in is not set up', async () => {
    const response = await app()(new Request(`${ORIGIN}/api/auth/sign-in`), {
      cloudflare: { env: { DB: env.DB, SITE_ORIGIN: ORIGIN, KINMEET_ENV: 'staging' } },
    })
    expect(response.status).toBe(503)
  })

  it('only comes back to admin pages', () => {
    expect(safeNext('/admin/forms/abc')).toBe('/admin/forms/abc')
    for (const value of [
      'https://example.com',
      '//example.com',
      '/admin//x',
      '/',
      '/admin?x=1',
      5,
    ]) {
      expect(safeNext(value)).toBe('/admin')
    }
  })
})

describe('coming back from Kinmeet mail', () => {
  it('starts a session for a passkey sign-in with a role, and returns to the page', async () => {
    const response = await finish(await start('?next=/admin/forms'))
    expect(response.status).toBe(302)
    expect(response.headers.get('Location')).toBe('/admin/forms')
    const session = setCookie(response, SESSION_COOKIE)!
    expect(session.length).toBeGreaterThan(30)
    const line = response.headers.getSetCookie().find((l) => l.startsWith(SESSION_COOKIE))!
    expect(line).toMatch(/HttpOnly/)
    expect(line).toMatch(/Secure/)
    expect(line).toMatch(/SameSite=Lax/)
    // The code was swapped with the PKCE verifier, and the client authenticated.
    expect(provider.tokenRequests[0]!.get('grant_type')).toBe('authorization_code')
    expect(provider.tokenRequests[0]!.get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{43}$/)

    const row = await env.DB.prepare('SELECT * FROM sessions').first<Record<string, unknown>>()
    expect(row!.id_hash).toBe(await sha256Hex(session))
    expect(row!.subject).toBe('mail:usr_testorganiser')
    expect(row!.roles).toBe('["secretary","chair"]')
    expect(row!.refresh_ciphertext).not.toContain('mfrt_')

    const me = await request('/api/admin/me', { cookies: [cookie(session)] })
    expect(await me.json()).toMatchObject({
      ok: true,
      name: 'Test Organiser',
      address: 'test.organiser@example.org',
      roles: ['secretary', 'chair'],
      fresh: true,
    })
  })

  it.each([
    ['a password alone', { amr: ['pwd'] }, 'two_step_required'],
    ['another domain', { email: 'someone@example.com' }, 'address_not_allowed'],
    ['no known role', { roles: ['owner'] }, 'no_role'],
  ])('refuses %s, stores nothing and ends the tokens', async (_name, claims, problem) => {
    const response = await finish(await start(), { claims })
    expect(response.headers.get('Location')).toBe(`/sign-in?problem=${problem}`)
    expect(setCookie(response, SESSION_COOKIE)).toBeNull()
    expect(await sessionCount()).toBe(0)
    expect(provider.revoked).toHaveLength(1)
  })

  it('takes hyphenated role keys from Kinmeet mail as the P4 roles (#186)', async () => {
    const response = await finish(await start(), {
      claims: { roles: ['central-team', 'safeguarding-lead'] },
    })
    expect(response.headers.get('Location')).toBe('/admin')
    const row = await env.DB.prepare('SELECT roles FROM sessions').first<{ roles: string }>()
    expect(row!.roles).toBe('["central_team","safeguarding_lead"]')
  })

  it('accepts a password with a second step', async () => {
    const response = await finish(await start(), { claims: { amr: ['pwd', 'otp', 'mfa'] } })
    expect(response.headers.get('Location')).toBe('/admin')
    expect(await sessionCount()).toBe(1)
  })

  it.each([
    ['a different state', { state: 'made-up-state' }],
    ['a different nonce', { claims: { nonce: 'made-up-nonce' } }],
    ['another audience', { claims: { aud: 'another-client', azp: 'another-client' } }],
    ['another issuer', { claims: { iss: 'https://mail.example.com' } }],
    ['an expired token', { claims: { exp: Math.floor(Date.now() / 1000) - 600 } }],
  ])('refuses %s', async (_name, options) => {
    const response = await finish(await start(), options)
    expect(response.headers.get('Location')).toMatch(/^\/sign-in\?problem=(expired|refused)$/)
    expect(await sessionCount()).toBe(0)
  })

  it('refuses a token signed with another key', async () => {
    const other = await fakeProvider()
    // The fake made last answers fetch, so its key is the one published.
    provider = await fakeProvider()
    const forged = await other.sign(baseClaims())
    const config = authConfig({ ...AUTH_ENV, KINMEET_ENV: 'staging' })!
    await expect(verifyIdToken(config, forged, { nonce: null })).rejects.toThrow(ProviderRefused)
    await expect(
      verifyIdToken(config, await provider.sign(baseClaims()), { nonce: null }),
    ).resolves.toMatchObject({
      sub: 'usr_testorganiser',
    })
  })

  it('refuses a callback with no flow cookie', async () => {
    const response = await request('/api/auth/callback?code=x&state=y')
    expect(response.headers.get('Location')).toBe('/sign-in?problem=expired')
  })

  it('says when the provider cannot be reached', async () => {
    const started = await start()
    provider.tokenStatus = 500
    const response = await finish(started)
    expect(response.headers.get('Location')).toBe('/sign-in?problem=unavailable')
  })
})

describe('the passkey re-check', () => {
  it('records a fresh passkey sign-in on the same session', async () => {
    const token = await signedIn(env.DB, { fresh: false, roles: ['secretary'] })
    const response = await finish(await start('?confirm=1&next=/admin/forms'), {
      cookies: [cookie(token)],
    })
    expect(response.headers.get('Location')).toBe('/admin/forms')
    const row = await env.DB.prepare('SELECT reasserted_at FROM sessions WHERE id_hash = ?')
      .bind(await sha256Hex(token))
      .first<{ reasserted_at: number | null }>()
    expect(row!.reasserted_at).not.toBeNull()
    // The session's old refresh token is ended.
    expect(provider.revoked).toContain('mfrt_test_refresh_token')
    expect(await sessionCount()).toBe(1)
  })

  it('does not accept a password and code instead of a passkey', async () => {
    const token = await signedIn(env.DB, { fresh: false })
    const response = await finish(await start('?confirm=1'), {
      cookies: [cookie(token)],
      claims: { amr: ['pwd', 'otp', 'mfa'] },
    })
    expect(response.headers.get('Location')).toBe('/sign-in?problem=passkey_required')
    const row = await env.DB.prepare('SELECT reasserted_at FROM sessions').first<{
      reasserted_at: number | null
    }>()
    expect(row!.reasserted_at).toBeNull()
  })

  it('does not accept an old sign-in', async () => {
    const token = await signedIn(env.DB, { fresh: false })
    const response = await finish(await start('?confirm=1'), {
      cookies: [cookie(token)],
      claims: { auth_time: Math.floor(Date.now() / 1000) - 10 * 60 },
    })
    expect(response.headers.get('Location')).toBe('/sign-in?problem=passkey_required')
  })

  // With no max_age sent to Kinmeet mail (it loops on it), the callback's two-minute window is
  // the only freshness check, so both sides of it are pinned here.
  it('accepts a passkey sign-in from 90 seconds ago and refuses one from 3 minutes ago', async () => {
    const now = Math.floor(Date.now() / 1000)
    const recent = await signedIn(env.DB, { fresh: false })
    const accepted = await finish(await start('?confirm=1&next=/admin/people'), {
      cookies: [cookie(recent)],
      claims: { auth_time: now - 90 },
    })
    expect(accepted.headers.get('Location')).toBe('/admin/people')
    const row = await env.DB.prepare('SELECT reasserted_at FROM sessions WHERE id_hash = ?')
      .bind(await sha256Hex(recent))
      .first<{ reasserted_at: number | null }>()
    expect(row!.reasserted_at).toBe(now - 90)

    const stale = await signedIn(env.DB, { fresh: false })
    const refused = await finish(await start('?confirm=1'), {
      cookies: [cookie(stale)],
      claims: { auth_time: now - 3 * 60 },
    })
    expect(refused.headers.get('Location')).toBe('/sign-in?problem=passkey_required')
  })
})

describe('the 15-minute re-check', () => {
  const due = () => Math.floor(Date.now() / 1000) - RECHECK_SECONDS - 1

  it('asks the provider again and takes the new roles', async () => {
    const token = await signedIn(env.DB, { checkedAt: due(), roles: ['secretary'] })
    provider.claims = baseClaims({ roles: ['central_team'] })
    const me = await request('/api/admin/me', { cookies: [cookie(token)] })
    expect(me.status).toBe(200)
    expect(await me.json()).toMatchObject({ roles: ['central_team'] })
    expect(provider.tokenRequests[0]!.get('grant_type')).toBe('refresh_token')
    expect(provider.tokenRequests[0]!.get('refresh_token')).toBe('mfrt_test_refresh_token')
    // Not asked again until the next 15 minutes are up.
    await request('/api/admin/me', { cookies: [cookie(token)] })
    expect(provider.tokenRequests).toHaveLength(1)
  })

  it('ends the session when the provider says no', async () => {
    const token = await signedIn(env.DB, { checkedAt: due() })
    provider.tokenStatus = 400
    const me = await request('/api/admin/me', { cookies: [cookie(token)] })
    expect(me.status).toBe(401)
    expect(await sessionCount()).toBe(0)
  })

  it('ends the session when every role is gone', async () => {
    const token = await signedIn(env.DB, { checkedAt: due() })
    provider.claims = baseClaims({ roles: [] })
    expect((await request('/api/admin/me', { cookies: [cookie(token)] })).status).toBe(401)
    expect(await sessionCount()).toBe(0)
  })

  it('fails closed, and tries again next time, when the provider is down', async () => {
    const checkedAt = due()
    const token = await signedIn(env.DB, { checkedAt })
    provider.tokenStatus = 500
    expect((await request('/api/admin/me', { cookies: [cookie(token)] })).status).toBe(503)
    const row = await env.DB.prepare('SELECT checked_at FROM sessions').first<{
      checked_at: number
    }>()
    expect(row!.checked_at).toBe(checkedAt)
  })
})

describe('signing out', () => {
  it('deletes the session and ends its refresh token', async () => {
    const token = await signedIn(env.DB)
    const response = await request('/api/auth/sign-out', {
      method: 'POST',
      cookies: [cookie(token)],
      origin: ORIGIN,
    })
    expect(response.status).toBe(200)
    expect(await sessionCount()).toBe(0)
    expect(provider.revoked).toEqual(['mfrt_test_refresh_token'])
    expect((await request('/api/admin/me', { cookies: [cookie(token)] })).status).toBe(401)
  })

  it('only from our own site', async () => {
    const token = await signedIn(env.DB)
    const response = await request('/api/auth/sign-out', {
      method: 'POST',
      cookies: [cookie(token)],
      origin: 'https://example.com',
    })
    expect(response.status).toBe(403)
    expect(await sessionCount()).toBe(1)
  })

  // A plain form post (no JavaScript, or before the page has loaded its scripts): under our
  // `Referrer-Policy: no-referrer` the browser sends `Origin: null`, but still says the request
  // came from our own site in `Sec-Fetch-Site`, which a page can't set (#249).
  const formPost = { 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'navigate' }

  it('from a plain form post on our own site, ends the session and goes home', async () => {
    const token = await signedIn(env.DB)
    const response = await request('/api/auth/sign-out', {
      method: 'POST',
      cookies: [cookie(token)],
      origin: 'null',
      headers: formPost,
    })
    expect(response.status).toBe(303)
    expect(response.headers.get('Location')).toBe('/')
    expect(await sessionCount()).toBe(0)
    expect(setCookie(response, SESSION_COOKIE)).toBe('')
    expect(response.headers.getSetCookie().join('\n')).toMatch(/Max-Age=0/)
  })

  it('refuses an `Origin: null` post that is not from our own site', async () => {
    const token = await signedIn(env.DB)
    for (const site of ['cross-site', 'same-site', 'none']) {
      const response = await request('/api/auth/sign-out', {
        method: 'POST',
        cookies: [cookie(token)],
        origin: 'null',
        headers: { ...formPost, 'Sec-Fetch-Site': site },
      })
      // A refused form post goes back to the admin home, which says signing out didn't work.
      expect(response.status).toBe(303)
      expect(response.headers.get('Location')).toBe('/admin?sign_out=refused')
      expect(setCookie(response, SESSION_COOKIE)).toBeNull()
    }
    // Without `Sec-Fetch-Site` at all, it is refused too.
    const bare = await request('/api/auth/sign-out', {
      method: 'POST',
      cookies: [cookie(token)],
      origin: 'null',
    })
    expect(bare.status).toBe(403)
    expect(await sessionCount()).toBe(1)
  })

  // Some browsers send no `Origin` at all on a same-origin form post; the same rule applies (Kit).
  it('with no `Origin`, ends the session only when `Sec-Fetch-Site` says same-origin', async () => {
    const token = await signedIn(env.DB)
    const response = await request('/api/auth/sign-out', {
      method: 'POST',
      cookies: [cookie(token)],
      headers: { 'Sec-Fetch-Site': 'same-origin' },
    })
    expect(response.status).toBe(200)
    expect(await sessionCount()).toBe(0)
    expect(setCookie(response, SESSION_COOKIE)).toBe('')
  })

  it('refuses a post with no `Origin` and no `Sec-Fetch-Site`, and keeps the session', async () => {
    const token = await signedIn(env.DB)
    const response = await request('/api/auth/sign-out', {
      method: 'POST',
      cookies: [cookie(token)],
    })
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ ok: false, error: 'forbidden' })
    expect(setCookie(response, SESSION_COOKIE)).toBeNull()
    expect(await sessionCount()).toBe(1)
  })

  it("refuses another site's `Origin`, even with `Sec-Fetch-Site: same-origin`", async () => {
    const token = await signedIn(env.DB)
    const response = await request('/api/auth/sign-out', {
      method: 'POST',
      cookies: [cookie(token)],
      origin: 'https://example.com',
      headers: { 'Sec-Fetch-Site': 'same-origin' },
    })
    expect(response.status).toBe(403)
    expect(setCookie(response, SESSION_COOKIE)).toBeNull()
    expect(await sessionCount()).toBe(1)
  })

  // A browser without Fetch Metadata's `Sec-Fetch-Mode` still asks for a page on a form post.
  it('answers a form post that asks for HTML, with no `Sec-Fetch-Mode`, with a 303', async () => {
    const token = await signedIn(env.DB)
    const response = await request('/api/auth/sign-out', {
      method: 'POST',
      cookies: [cookie(token)],
      origin: ORIGIN,
      headers: { Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' },
    })
    expect(response.status).toBe(303)
    expect(response.headers.get('Location')).toBe('/')
    expect(await sessionCount()).toBe(0)
  })

  it('answers a script with JSON, not a redirect', async () => {
    const token = await signedIn(env.DB)
    const response = await request('/api/auth/sign-out', {
      method: 'POST',
      cookies: [cookie(token)],
      origin: ORIGIN,
      headers: { 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors' },
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect(await sessionCount()).toBe(0)
  })
})
