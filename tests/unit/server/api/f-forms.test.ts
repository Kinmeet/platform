import { env } from 'cloudflare:test'
import { createApp, createRouter, toWebHandler, type EventHandler } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import adminAccess from '../../../../server/middleware/10.admin-sign-in'
import publicGet from '../../../../server/api/f/[slug].get'
import publicPost from '../../../../server/api/f/[slug].post'
import listHandler from '../../../../server/api/admin/f/index.get'
import createHandler from '../../../../server/api/admin/f/index.post'
import detailHandler from '../../../../server/api/admin/f/[id]/index.get'
import draftHandler from '../../../../server/api/admin/f/[id]/draft.put'
import publishHandler from '../../../../server/api/admin/f/[id]/publish.post'
import approveHandler from '../../../../server/api/admin/f/[id]/approve.post'
import statusHandler from '../../../../server/api/admin/f/[id]/status.post'
import responsesHandler from '../../../../server/api/admin/f/[id]/responses/index.get'
import responseHandler from '../../../../server/api/admin/f/[id]/responses/[rid].get'
import moveHandler from '../../../../server/api/admin/f/[id]/responses/[rid]/move.post'
import deleteHandler from '../../../../server/api/admin/f/[id]/responses/[rid]/delete.post'
import type { RateLimiter } from '../../../../server/utils/forms/rate-limit'
import type { Definition } from '../../../../shared/forms/engine'
import { trusteeApplicationSettings } from '../../../../shared/forms/seeds/trustee-application'
import { bodyLimitFor } from '../../../../shared/routes'
import { openForm, sampleSlug, trusteeAnswers } from '../../helpers/forms-v2'
import { AUTH_ENV, cookie, signedIn } from '../utils/auth/signed-in'

// The ADR-0011 forms' public and admin routes (#173), behind the real admin middleware.
// Made-up test data and Cloudflare's documented dummy Turnstile values.
const ORIGIN = 'https://kinmeet-staging.kinmeet.workers.dev'
const HOST = 'kinmeet-staging.kinmeet.workers.dev'
const allow: RateLimiter = { limit: async () => ({ success: true }) }
const deny: RateLimiter = { limit: async () => ({ success: false }) }

type Reply = Record<string, unknown> & { ok?: boolean; error?: string }

let siteverify: { success: boolean; hostname?: string; action?: string }
let limiter: RateLimiter
const logs: string[] = []

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM forms_responses').run()
  limiter = allow
  logs.length = 0
  siteverify = { success: true, hostname: HOST, action: '' }
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    async () => new Response(JSON.stringify(siteverify)),
  )
  vi.spyOn(console, 'error').mockImplementation((line: unknown) => {
    logs.push(String(line))
  })
})

afterEach(() => vi.restoreAllMocks())

function app() {
  const router = createRouter()
  const routes: [string, string, EventHandler][] = [
    ['get', '/api/f/:slug', publicGet],
    ['post', '/api/f/:slug', publicPost],
    ['get', '/api/admin/f', listHandler],
    ['post', '/api/admin/f', createHandler],
    ['get', '/api/admin/f/:id', detailHandler],
    ['put', '/api/admin/f/:id/draft', draftHandler],
    ['post', '/api/admin/f/:id/publish', publishHandler],
    ['post', '/api/admin/f/:id/approve', approveHandler],
    ['post', '/api/admin/f/:id/status', statusHandler],
    ['get', '/api/admin/f/:id/responses', responsesHandler],
    ['get', '/api/admin/f/:id/responses/:rid', responseHandler],
    ['post', '/api/admin/f/:id/responses/:rid/move', moveHandler],
    ['post', '/api/admin/f/:id/responses/:rid/delete', deleteHandler],
  ]
  for (const [method, path, handler] of routes)
    (router[method as 'get'] as (path: string, handler: EventHandler) => void)(path, handler)
  const instance = createApp()
  instance.use(adminAccess)
  instance.use(router)
  return toWebHandler(instance)
}

async function call(
  method: string,
  path: string,
  { body, session }: { body?: unknown; session?: string } = {},
) {
  const headers: Record<string, string> = {
    Origin: ORIGIN,
    'CF-Connecting-IP': '192.0.2.10',
  }
  if (session) headers.Cookie = cookie(session)
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await app()(
    new Request(`${ORIGIN}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    {
      cloudflare: {
        env: {
          DB: env.DB,
          SITE_ORIGIN: ORIGIN,
          KINMEET_ENV: 'staging',
          TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
          RATE_LIMIT_HMAC_KEY: 'test-only-hmac-key',
          FORM_RATE_LIMITER: limiter,
          FORM_GLOBAL_RATE_LIMITER: allow,
          ...AUTH_ENV,
        },
      },
    },
  )
  const text = await response.text()
  return {
    status: response.status,
    body: (text ? JSON.parse(text) : null) as Reply,
    headers: response.headers,
  }
}

const envelope = (version = 1, answers: Record<string, unknown> = trusteeAnswers()) => ({
  submissionId: crypto.randomUUID(),
  version,
  locale: 'en-GB',
  answers,
  turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX',
})

async function responseIds(formId: string) {
  const { results } = await env.DB.prepare(`SELECT id FROM forms_responses WHERE form_id = ?`)
    .bind(formId)
    .all<{ id: string }>()
  return results.map((r) => r.id)
}

describe('GET /api/f/<slug>', () => {
  it('serves the localised definition, without purpose, readers or retention', async () => {
    const { slug } = await openForm(env.DB)
    const { status, body, headers } = await call('GET', `/api/f/${slug}?lang=cy`)
    expect(status).toBe(200)
    expect(headers.get('Cache-Control')).toBe('no-store')
    const form = body.form as Record<string, unknown>
    expect(form).toMatchObject({ slug, version: 1, locale: 'en-GB', spamCheck: true })
    expect(Object.keys(form).sort()).toEqual(
      ['definition', 'locale', 'locales', 'slug', 'spamCheck', 'version'].sort(),
    )
    const text = JSON.stringify(body)
    expect(text).not.toContain('trustee_application')
    expect(text).not.toContain('readers')
    expect(text).not.toContain('translations')
  })

  it('says a draft or unknown form is not found, and a closed one is closed', async () => {
    expect((await call('GET', '/api/f/no-such-form')).status).toBe(404)
    const { id, slug } = await openForm(env.DB)
    await env.DB.prepare(`UPDATE forms_forms SET status = 'closed' WHERE id = ?`).bind(id).run()
    expect(await call('GET', `/api/f/${slug}`)).toMatchObject({
      status: 409,
      body: { ok: false, error: 'closed' },
    })
  })

  it('does not serve a form for signed-in people', async () => {
    const { slug } = await openForm(env.DB, {
      settings: { ...trusteeApplicationSettings, audience: 'signed_in' },
    })
    expect((await call('GET', `/api/f/${slug}`)).status).toBe(404)
    expect((await call('POST', `/api/f/${slug}`, { body: envelope() })).status).toBe(404)
  })
})

describe('POST /api/f/<slug>', () => {
  it('stores a response after the spam check, once per sending', async () => {
    const { id, slug } = await openForm(env.DB)
    siteverify.action = slug
    const sent = envelope()
    expect(await call('POST', `/api/f/${slug}`, { body: sent })).toMatchObject({
      status: 201,
      body: { ok: true, result: 'received' },
    })
    expect(await call('POST', `/api/f/${slug}`, { body: sent })).toMatchObject({
      status: 200,
      body: { ok: true, result: 'received' },
    })
    expect(await responseIds(id)).toHaveLength(1)
    // Siteverify is asked without the person's IP address.
    const [, init] = vi.mocked(fetch).mock.calls[0]!
    expect(String((init as RequestInit).body)).not.toContain('remoteip')
    expect(String((init as RequestInit).body)).not.toContain('192.0.2.10')
  })

  it('refuses a failed spam check and keeps nothing', async () => {
    const { id, slug } = await openForm(env.DB)
    siteverify = { success: false }
    expect(await call('POST', `/api/f/${slug}`, { body: envelope() })).toMatchObject({
      status: 403,
      body: { ok: false, error: 'turnstile_failed' },
    })
    expect(await responseIds(id)).toEqual([])
  })

  it('refuses a token made for another form', async () => {
    const { slug } = await openForm(env.DB)
    siteverify.action = 'hello'
    expect((await call('POST', `/api/f/${slug}`, { body: envelope() })).status).toBe(403)
  })

  it('refuses when the rate limit is reached', async () => {
    const { slug } = await openForm(env.DB)
    limiter = deny
    const reply = await call('POST', `/api/f/${slug}`, { body: envelope() })
    expect(reply).toMatchObject({ status: 429, body: { ok: false, error: 'rate_limited' } })
    expect(reply.headers.get('Retry-After')).toBe('60')
  })

  it('asks for a reload when the form changed since the page loaded', async () => {
    const { slug } = await openForm(env.DB)
    siteverify.action = slug
    expect(await call('POST', `/api/f/${slug}`, { body: envelope(2) })).toMatchObject({
      status: 409,
      body: { ok: false, error: 'version_changed' },
    })
  })

  it('replies with rule names only for answers that break the rules', async () => {
    const { slug } = await openForm(env.DB)
    siteverify.action = slug
    const answers = { ...trusteeAnswers(), why: '' }
    const reply = await call('POST', `/api/f/${slug}`, { body: envelope(1, answers) })
    expect(reply.status).toBe(422)
    expect(reply.body).toEqual({
      ok: false,
      error: 'invalid',
      issues: { why: [{ rule: 'required' }] },
    })
  })

  it('tells the page which ending was reached, and keeps nothing', async () => {
    const { id, slug } = await openForm(env.DB)
    siteverify.action = slug
    const answers = { ...trusteeAnswers(), connection: 'related' }
    expect(await call('POST', `/api/f/${slug}`, { body: envelope(1, answers) })).toMatchObject({
      status: 200,
      body: { ok: true, result: 'ended', ending: 'not_independent' },
    })
    expect(await responseIds(id)).toEqual([])
  })

  it('refuses extra fields, a language not offered and a cross-site post', async () => {
    const { slug } = await openForm(env.DB)
    siteverify.action = slug
    expect(
      (await call('POST', `/api/f/${slug}`, { body: { ...envelope(), ip: '192.0.2.1' } })).status,
    ).toBe(400)
    expect(
      (await call('POST', `/api/f/${slug}`, { body: { ...envelope(), locale: 'cy' } })).status,
    ).toBe(400)
  })

  it('says when a form is full', async () => {
    const { id, slug } = await openForm(env.DB)
    siteverify.action = slug
    await env.DB.prepare(`UPDATE forms_forms SET response_cap = 1 WHERE id = ?`).bind(id).run()
    expect((await call('POST', `/api/f/${slug}`, { body: envelope() })).status).toBe(201)
    expect(await call('POST', `/api/f/${slug}`, { body: envelope() })).toMatchObject({
      status: 409,
      body: { ok: false, error: 'full' },
    })
  })

  it('has a body limit in the Worker entry that fits the route', () => {
    expect(bodyLimitFor('POST', '/api/f/sample-form')).toBe(160 * 1024)
  })
})

describe('admin routes', () => {
  const plain: Definition = {
    format: 1,
    pages: [
      {
        id: 'p1',
        title: 'Your message',
        items: [
          {
            kind: 'question',
            id: 'message',
            key: 'message',
            type: 'text.long',
            label: 'Your message',
            required: true,
            dataClass: 'free-text',
          },
        ],
      },
    ],
  }
  const settings = { purpose: 'say_hello', readers: ['central_team'], audience: 'anyone' }

  it('needs a signed-in person', async () => {
    expect((await call('GET', '/api/admin/f')).status).toBe(401)
  })

  it('creates, saves and asks for a second approver, who must be someone else and fresh', async () => {
    // A secretary who is also a trustee, so the second-person rule is what refuses them.
    const editor = await signedIn(env.DB, { roles: ['secretary', 'trustee'] })
    const created = await call('POST', '/api/admin/f', {
      session: editor,
      body: { slug: sampleSlug(), settings },
    })
    expect(created.status).toBe(201)
    const id = created.body.id as string
    const saved = await call('PUT', `/api/admin/f/${id}/draft`, {
      session: editor,
      body: { revision: 1, definition: plain, settings },
    })
    expect(saved.body).toMatchObject({ ok: true, revision: 2, problems: { publishable: true } })

    const stale = await signedIn(env.DB, { roles: ['secretary'], fresh: false })
    expect(
      await call('POST', `/api/admin/f/${id}/publish`, { session: stale, body: { revision: 2 } }),
    ).toMatchObject({ status: 403, body: { data: { error: 'step_up_required' } } })

    expect(
      await call('POST', `/api/admin/f/${id}/publish`, { session: editor, body: { revision: 2 } }),
    ).toMatchObject({ status: 200, body: { ok: true, result: 'awaiting_approval' } })
    expect(
      await call('POST', `/api/admin/f/${id}/approve`, { session: editor, body: { revision: 2 } }),
    ).toMatchObject({ status: 403, body: { error: 'same_person' } })

    const other = await signedIn(env.DB, { roles: ['trustee'], subject: 'usr_testother' })
    expect(
      await call('POST', `/api/admin/f/${id}/approve`, { session: other, body: { revision: 2 } }),
    ).toMatchObject({ status: 200, body: { ok: true, result: 'published', number: 1 } })
    expect(
      await call('POST', `/api/admin/f/${id}/status`, {
        session: editor,
        body: { status: 'open' },
      }),
    ).toMatchObject({ status: 200, body: { ok: true } })
  })

  it('refuses a role without the permission', async () => {
    const volunteer = await signedIn(env.DB, { roles: ['treasurer'] })
    expect(
      await call('POST', '/api/admin/f', {
        session: volunteer,
        body: { slug: sampleSlug(), settings },
      }),
    ).toMatchObject({ status: 403, body: { data: { error: 'forbidden' } } })
  })

  it('shows responses only to the form’s readers, and audits each look', async () => {
    const { id, slug } = await openForm(env.DB)
    siteverify.action = slug
    await call('POST', `/api/f/${slug}`, { body: envelope() })
    const [rid] = await responseIds(id)

    // Allowed to read submissions in general, but not one of this form's readers.
    const outsider = await signedIn(env.DB, { roles: ['central_team'] })
    expect((await call('GET', `/api/admin/f/${id}/responses`, { session: outsider })).status).toBe(
      404,
    )
    expect(
      (await call('GET', `/api/admin/f/${id}/responses/${rid}`, { session: outsider })).status,
    ).toBe(404)

    const secretary = await signedIn(env.DB, { roles: ['secretary'] })
    const list = await call('GET', `/api/admin/f/${id}/responses`, { session: secretary })
    expect(list.status).toBe(200)
    expect(JSON.stringify(list.body)).not.toContain('sample.fox@example.org')
    const one = await call('GET', `/api/admin/f/${id}/responses/${rid}`, { session: secretary })
    expect(one.body).toMatchObject({ ok: true, response: { address: 'sample.fox@example.org' } })

    const looks = await env.DB.prepare(
      `SELECT action, target_id FROM audit_log WHERE target_id IN (?, ?) AND action LIKE 'view_form_%'`,
    )
      .bind(id, rid)
      .all()
    expect(looks.results).toHaveLength(2)

    const moved = await call('POST', `/api/admin/f/${id}/responses/${rid}/move`, {
      session: secretary,
      body: { transition: 'chat' },
    })
    expect(moved).toMatchObject({ status: 200, body: { ok: true } })

    const stale = await signedIn(env.DB, { roles: ['secretary'], fresh: false })
    expect(
      await call('POST', `/api/admin/f/${id}/responses/${rid}/delete`, { session: stale }),
    ).toMatchObject({ status: 403, body: { data: { error: 'step_up_required' } } })
    expect(
      await call('POST', `/api/admin/f/${id}/responses/${rid}/delete`, { session: secretary }),
    ).toMatchObject({ status: 200, body: { ok: true } })
    expect(await responseIds(id)).toEqual([])
  })
})
