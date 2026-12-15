import { env } from 'cloudflare:test'
import { createApp, defineEventHandler, toWebHandler } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import adminAccess from '../../../../../server/middleware/10.admin-sign-in'
import listForms from '../../../../../server/api/admin/f/index.get'
import createForm from '../../../../../server/api/admin/f/index.post'
import { isAdminPath } from '../../../../../server/utils/admin/guard'
import { AUTH_ENV, cookie, signedIn } from '../auth/signed-in'

const ORIGIN = 'https://kinmeet-staging.kinmeet.workers.dev'
// The admin routes the sign-in guards, with two real ones behind it: the forms list (a read)
// and making a form (an action). Made-up test data only.

beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    async () => new Response('not expected', { status: 500 }),
  )
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => vi.restoreAllMocks())

function app() {
  const instance = createApp()
  instance.use(adminAccess)
  instance.use(
    '/api/admin/f',
    defineEventHandler((event) => (event.method === 'POST' ? createForm(event) : listForms(event))),
  )
  instance.use(
    '/',
    defineEventHandler(() => 'public page'),
  )
  return toWebHandler(instance)
}

async function call(
  path: string,
  {
    method = 'GET',
    token,
    origin,
    fetchSite,
    config = true,
  }: {
    method?: string
    token?: string
    origin?: string
    fetchSite?: string
    config?: boolean
  } = {},
) {
  const headers: Record<string, string> = {}
  if (token) headers.Cookie = cookie(token)
  if (origin) headers.Origin = origin
  if (fetchSite) headers['Sec-Fetch-Site'] = fetchSite
  return app()(new Request(`${ORIGIN}${path}`, { method, headers }), {
    cloudflare: {
      env: {
        DB: env.DB,
        SITE_ORIGIN: ORIGIN,
        KINMEET_ENV: 'staging',
        ...(config ? AUTH_ENV : {}),
      },
    },
  })
}

const fresh = () => {
  return signedIn(env.DB)
}

describe('isAdminPath', () => {
  it('covers the admin page and API only', () => {
    for (const path of ['/admin', '/admin/', '/admin?x=1', '/api/admin/f', '/api/admin']) {
      expect(isAdminPath(path)).toBe(true)
    }
    for (const path of ['/', '/administrator', '/api/f/hello', '/api/administer', '/x/admin']) {
      expect(isAdminPath(path)).toBe(false)
    }
  })
})

describe('admin sign-in', () => {
  it('refuses the admin API when signed out, and marks it noindex', async () => {
    const response = await call('/api/admin/f')
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({
      ok: false,
      error: 'signed_out',
      signIn: '/sign-in',
    })
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow')
  })

  it('sends the admin page to the sign-in page, and comes back to it', async () => {
    const response = await call('/admin/forms')
    expect(response.status).toBe(302)
    // The page offers a passkey and, until the switch-over, Kinmeet mail (#232).
    expect(response.headers.get('Location')).toBe('/sign-in?next=%2Fadmin%2Fforms')
  })

  it('refuses a made-up session cookie, and clears it', async () => {
    const response = await call('/api/admin/f', { token: 'not-a-session' })
    expect(response.status).toBe(401)
    expect(response.headers.get('Set-Cookie')).toMatch(/__Host-kinmeet_session=;/)
  })

  it('refuses an expired session', async () => {
    const past = Math.floor(Date.now() / 1000) - 13 * 60 * 60
    const token = await signedIn(env.DB, { now: past })
    expect((await call('/api/admin/f', { token })).status).toBe(401)
  })

  it('lets a signed-in person with the permission read the list', async () => {
    const response = await call('/api/admin/f', { token: await fresh() })
    expect(response.status).toBe(200)
    const body = (await response.json()) as { ok: boolean; forms: { slug: string }[] }
    expect(body.ok).toBe(true)
    expect(body.forms.map((f) => f.slug)).toEqual(expect.arrayContaining(['hello', 'trustee']))
  })

  it('refuses a signed-in person whose roles do not give the permission', async () => {
    const token = await signedIn(env.DB, { roles: ['treasurer'] })
    const response = await call('/api/admin/f', { token })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ data: { ok: false, error: 'forbidden' } })
  })

  it('fails closed when sign-in is not configured', async () => {
    const response = await call('/api/admin/f', { token: await fresh(), config: false })
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ ok: false, error: 'sign_in_unavailable' })
  })

  it('needs our own origin for an action, as well as the session', async () => {
    const token = await fresh()
    const path = '/api/admin/f'
    expect((await call(path, { method: 'POST', token })).status).toBe(403)
    expect(
      (await call(path, { method: 'POST', token, origin: 'https://example.com' })).status,
    ).toBe(403)
    // Past the guard, the route itself answers: no slug or settings were sent.
    const response = await call(path, { method: 'POST', token, origin: ORIGIN })
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({ ok: false })
  })

  it('refuses an admin API read reached from another site, such as a link', async () => {
    const token = await fresh()
    for (const fetchSite of ['cross-site', 'same-site', 'none']) {
      const response = await call('/api/admin/f', { token, fetchSite })
      expect(response.status).toBe(403)
      expect(await response.json()).toEqual({ ok: false, error: 'forbidden' })
    }
    const head = await call('/api/admin/f', { method: 'HEAD', token, fetchSite: 'cross-site' })
    expect(head.status).toBe(403)
  })

  it('lets an admin API read from our own page, or with no Sec-Fetch-Site, through', async () => {
    const token = await fresh()
    expect((await call('/api/admin/f', { token, fetchSite: 'same-origin' })).status).toBe(200)
    expect((await call('/api/admin/f', { token })).status).toBe(200)
  })

  it('still lets a link from another site open the admin page', async () => {
    const response = await call('/admin/forms', { token: await fresh(), fetchSite: 'cross-site' })
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('public page')
  })

  it('leaves other paths alone', async () => {
    const response = await call('/')
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('public page')
  })
})
