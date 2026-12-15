import { env } from 'cloudflare:test'
import { createApp, defineEventHandler, toWebHandler } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import adminAccess from '../../../../../server/middleware/10.admin-sign-in'
import repliedHandler from '../../../../../server/api/admin/hello/[id]/replied.post'
import messagesHandler from '../../../../../server/api/admin/messages.get'
import { isAdminPath } from '../../../../../server/utils/admin/guard'
import { AUTH_ENV, cookie, signedIn } from '../auth/signed-in'

const ORIGIN = 'https://kinmeet-staging.kinmeet.workers.dev'
const HELLO_ID = '00000000-0000-4000-8000-000000000001'

beforeEach(async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    async () => new Response('not expected', { status: 500 }),
  )
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await env.DB.batch([
    env.DB.prepare('DELETE FROM hello_messages'),
    env.DB.prepare('DELETE FROM form_submissions'),
    env.DB.prepare(
      `INSERT INTO hello_messages (id, submission_id, call_name, email, message, received_at, delete_after)
       VALUES (?, '00000000-0000-4000-8000-0000000000a1', 'Test Fox', 'test.fox@example.com', 'Made-up.', 1, 2)`,
    ).bind(HELLO_ID),
  ])
})

afterEach(() => vi.restoreAllMocks())

function app() {
  const instance = createApp()
  instance.use(adminAccess)
  instance.use('/api/admin/messages', messagesHandler)
  instance.use(
    `/api/admin/hello/${HELLO_ID}/replied`,
    defineEventHandler((event) => {
      event.context.params = { id: HELLO_ID }
      return repliedHandler(event)
    }),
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
    config = true,
  }: { method?: string; token?: string; origin?: string; config?: boolean } = {},
) {
  const headers: Record<string, string> = {}
  if (token) headers.Cookie = cookie(token)
  if (origin) headers.Origin = origin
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
    for (const path of ['/admin', '/admin/', '/admin?x=1', '/api/admin/messages', '/api/admin']) {
      expect(isAdminPath(path)).toBe(true)
    }
    for (const path of ['/', '/administrator', '/api/hello', '/api/administer', '/x/admin']) {
      expect(isAdminPath(path)).toBe(false)
    }
  })
})

describe('admin sign-in', () => {
  it('refuses the admin API when signed out, and marks it noindex', async () => {
    const response = await call('/api/admin/messages')
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({
      ok: false,
      error: 'signed_out',
      signIn: '/api/auth/sign-in',
    })
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow')
  })

  it('sends the admin page to sign in, and comes back to it', async () => {
    const response = await call('/admin/forms')
    expect(response.status).toBe(302)
    expect(response.headers.get('Location')).toBe('/api/auth/sign-in?next=%2Fadmin%2Fforms')
  })

  it('refuses a made-up session cookie, and clears it', async () => {
    const response = await call('/api/admin/messages', { token: 'not-a-session' })
    expect(response.status).toBe(401)
    expect(response.headers.get('Set-Cookie')).toMatch(/__Host-kinmeet_session=;/)
  })

  it('refuses an expired session', async () => {
    const past = Math.floor(Date.now() / 1000) - 13 * 60 * 60
    const token = await signedIn(env.DB, { now: past })
    expect((await call('/api/admin/messages', { token })).status).toBe(401)
  })

  it('lets a signed-in person with the permission read the list', async () => {
    const response = await call('/api/admin/messages', { token: await fresh() })
    expect(response.status).toBe(200)
    const body = (await response.json()) as { messages: { callName: string }[] }
    expect(body.messages.map((m) => m.callName)).toEqual(['Test Fox'])
  })

  it('refuses a signed-in person whose roles do not give the permission', async () => {
    const token = await signedIn(env.DB, { roles: ['treasurer'] })
    const response = await call('/api/admin/messages', { token })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ data: { ok: false, error: 'forbidden' } })
  })

  it('fails closed when sign-in is not configured', async () => {
    const response = await call('/api/admin/messages', { token: await fresh(), config: false })
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ ok: false, error: 'sign_in_unavailable' })
  })

  it('needs our own origin for an action, as well as the session', async () => {
    const token = await fresh()
    const path = `/api/admin/hello/${HELLO_ID}/replied`
    expect((await call(path, { method: 'POST', token })).status).toBe(403)
    expect(
      (await call(path, { method: 'POST', token, origin: 'https://example.com' })).status,
    ).toBe(403)
    const response = await call(path, { method: 'POST', token, origin: ORIGIN })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
  })

  it('leaves other paths alone', async () => {
    const response = await call('/')
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('public page')
  })
})
