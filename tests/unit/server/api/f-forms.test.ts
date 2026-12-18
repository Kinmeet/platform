import { env } from 'cloudflare:test'
import { createApp, createRouter, toWebHandler, type EventHandler } from 'h3'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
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
import windowHandler from '../../../../server/api/admin/f/[id]/window.put'
import responsesHandler from '../../../../server/api/admin/f/[id]/responses/index.get'
import responseHandler from '../../../../server/api/admin/f/[id]/responses/[rid].get'
import moveHandler from '../../../../server/api/admin/f/[id]/responses/[rid]/move.post'
import deleteHandler from '../../../../server/api/admin/f/[id]/responses/[rid]/delete.post'
import eventHandler from '../../../../server/api/admin/f/[id]/responses/[rid]/event.post'
import replyHandler from '../../../../server/api/admin/f/[id]/responses/[rid]/reply.post'
import handOverHandler from '../../../../server/api/admin/f/[id]/responses/[rid]/safeguarding.post'
import exportHandler from '../../../../server/api/admin/f/[id]/responses/export.get'
import withdrawHandler from '../../../../server/api/admin/f/[id]/withdraw.post'
import reviewHandler from '../../../../server/api/admin/f/[id]/responses/[rid]/review.put'
import conflictHandler from '../../../../server/api/admin/f/[id]/responses/[rid]/review/conflict.post'
import releaseHandler from '../../../../server/api/admin/f/[id]/responses/[rid]/review/release.post'
import commentHandOverHandler from '../../../../server/api/admin/f/[id]/responses/[rid]/review/[review]/safeguarding.post'
import queueHandler from '../../../../server/api/admin/f/reviews.get'
import {
  QUEUE_MAX,
  declareConflict,
  saveReview,
  unlinkSecretStatements,
} from '../../../../server/forms/reviews'
import { RESPONSE_BODY_CAP } from '../../../../server/forms/submit'
import { permissionsFor, type Permission } from '../../../../shared/auth/permissions'
import { findPurpose } from '../../../../shared/privacy/purposes'
import { p4Roles, type P4Role } from '../../../../shared/privacy/roles'
import { makeTestKey } from '../safeguarding/test-key'
import type { D1PreparedStatement } from '@cloudflare/workers-types'
import type { RateLimiter } from '../../../../server/utils/forms/rate-limit'
import type { Definition } from '../../../../shared/forms/engine'
import {
  trusteeApplication,
  trusteeApplicationSettings,
} from '../../../../shared/forms/seeds/trustee-application'
import {
  approve,
  findForm,
  requestPublish,
  saveDraft,
  setStatus,
  setWindow,
} from '../../../../server/forms/store'
import { sayHello, sayHelloSettings } from '../../../../shared/forms/seeds/say-hello'
import { addMonths } from '../../../../server/utils/retention'
import { bodyLimitFor } from '../../../../shared/routes'
import {
  EDITOR,
  SECOND,
  addOtherApprover,
  openForm,
  sampleSlug,
  trusteeAnswers,
} from '../../helpers/forms-v2'
import { AUTH_ENV, TEST_ACTOR, cookie, signedIn } from '../utils/auth/signed-in'
import { invitePerson } from '../../../../server/identity/people'
import { grantRoleToPerson } from '../../../../server/identity/roles'
import { identityStoreFromEnv } from '../../../../server/identity/store'
import { startPersonSession } from '../../../../server/utils/auth/sessions'
import { SEALING_ENV, sealedDb } from '../../helpers/sealed-db'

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

// Someone besides the people acting below holds forms.approve_second, so the second-person rule
// applies throughout this file. The only-approver exception is tested in approve-alone.test.ts.
beforeAll(async () => {
  await addOtherApprover(env.DB)
})

function app() {
  const router = createRouter()
  const routes: [string, string, EventHandler][] = [
    ['get', '/api/f/:slug', publicGet],
    ['post', '/api/f/:slug', publicPost],
    ['get', '/api/admin/f', listHandler],
    ['get', '/api/admin/f/reviews', queueHandler],
    ['post', '/api/admin/f', createHandler],
    ['get', '/api/admin/f/:id', detailHandler],
    ['put', '/api/admin/f/:id/draft', draftHandler],
    ['post', '/api/admin/f/:id/publish', publishHandler],
    ['post', '/api/admin/f/:id/approve', approveHandler],
    ['post', '/api/admin/f/:id/status', statusHandler],
    ['put', '/api/admin/f/:id/window', windowHandler],
    ['post', '/api/admin/f/:id/withdraw', withdrawHandler],
    ['get', '/api/admin/f/:id/responses', responsesHandler],
    ['get', '/api/admin/f/:id/responses/export', exportHandler],
    ['get', '/api/admin/f/:id/responses/:rid', responseHandler],
    ['post', '/api/admin/f/:id/responses/:rid/move', moveHandler],
    ['post', '/api/admin/f/:id/responses/:rid/delete', deleteHandler],
    ['post', '/api/admin/f/:id/responses/:rid/event', eventHandler],
    ['post', '/api/admin/f/:id/responses/:rid/reply', replyHandler],
    ['post', '/api/admin/f/:id/responses/:rid/safeguarding', handOverHandler],
    ['put', '/api/admin/f/:id/responses/:rid/review', reviewHandler],
    ['post', '/api/admin/f/:id/responses/:rid/review/conflict', conflictHandler],
    ['post', '/api/admin/f/:id/responses/:rid/review/release', releaseHandler],
    ['post', '/api/admin/f/:id/responses/:rid/review/:review/safeguarding', commentHandOverHandler],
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
  {
    body,
    session,
    raw,
    headers: extra = {},
    env: more = {},
  }: {
    body?: unknown
    session?: string
    /** A body sent exactly as given, in place of `body`. */
    raw?: string
    /** Headers to add or, with `undefined`, to leave out. */
    headers?: Record<string, string | undefined>
    env?: Record<string, unknown>
  } = {},
) {
  const headers: Record<string, string> = {
    Origin: ORIGIN,
    'CF-Connecting-IP': '192.0.2.10',
  }
  if (session) headers.Cookie = cookie(session)
  if (body !== undefined || raw !== undefined) headers['Content-Type'] = 'application/json'
  for (const [name, value] of Object.entries(extra))
    if (value === undefined) Reflect.deleteProperty(headers, name)
    else headers[name] = value
  const response = await app()(
    new Request(`${ORIGIN}${path}`, {
      method,
      headers,
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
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
          ...SEALING_ENV,
          ...AUTH_ENV,
          ...more,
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

async function findOpen(formId: string) {
  return (await env.DB.prepare(`SELECT status FROM forms_forms WHERE id = ?`)
    .bind(formId)
    .first<{ status: string }>())!
}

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
    // Stages, moves and reviewers are for staff, not the public page.
    expect(text).not.toContain('workflow')
    expect(text).not.toContain('appointed')
  })

  it('does not serve a form whose purpose no longer allows its settings', async () => {
    const { slug } = await openForm(env.DB)
    siteverify.action = slug
    // As if a reviewed change to the purposes had narrowed who may read these responses.
    const purpose = findPurpose('trustee_application') as { readers: readonly string[] }
    const readers = purpose.readers
    purpose.readers = ['chair']
    try {
      expect((await call('GET', `/api/f/${slug}`)).status).toBe(404)
      expect((await call('POST', `/api/f/${slug}`, { body: envelope() })).status).toBe(404)
    } finally {
      purpose.readers = readers
    }
    expect(logs.some((line) => line.includes('form_version_policy'))).toBe(true)
    expect((await call('GET', `/api/f/${slug}`)).status).toBe(200)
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

  it('refuses an application while its volunteer role is not open, and keeps nothing', async () => {
    const { id, slug } = await openForm(env.DB)
    siteverify.action = slug
    // A made-up role with the form's slug: the form is its application (ADR-0020).
    const roleId = crypto.randomUUID()
    await env.DB.prepare(
      `INSERT INTO volunteer_roles (id, slug, status, position, revision, content, created_at, updated_at)
       VALUES (?, ?, 'draft', 900, 1, ?, 0, 0)`,
    )
      .bind(roleId, slug, JSON.stringify({ 'en-GB': { title: 'Sample role' } }))
      .run()
    for (const status of ['draft', 'listed']) {
      await env.DB.prepare(`UPDATE volunteer_roles SET status = ? WHERE id = ?`)
        .bind(status, roleId)
        .run()
      expect((await call('POST', `/api/f/${slug}`, { body: envelope() })).status, status).toBe(404)
      expect(await responseIds(id), status).toEqual([])
    }
    await env.DB.prepare(`UPDATE volunteer_roles SET status = 'open' WHERE id = ?`)
      .bind(roleId)
      .run()
    expect((await call('POST', `/api/f/${slug}`, { body: envelope() })).status).toBe(201)
    expect(await responseIds(id)).toHaveLength(1)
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

  it('refuses a cross-site post or one that is not JSON, and keeps nothing', async () => {
    const { id, slug } = await openForm(env.DB)
    siteverify.action = slug
    expect(
      (
        await call('POST', `/api/f/${slug}`, {
          body: envelope(),
          headers: { Origin: 'https://attacker.example.com' },
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await call('POST', `/api/f/${slug}`, {
          body: envelope(),
          headers: { 'Content-Type': undefined },
        })
      ).status,
    ).toBe(400)
    expect(await responseIds(id)).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('refuses a body over the cap before the spam check, and keeps nothing', async () => {
    const { id, slug } = await openForm(env.DB)
    siteverify.action = slug
    const sent = JSON.stringify(envelope())
    const raw = sent.slice(0, -1) + ' '.repeat(RESPONSE_BODY_CAP + 1 - sent.length) + '}'
    expect(raw.length).toBe(RESPONSE_BODY_CAP + 1)
    expect(await call('POST', `/api/f/${slug}`, { raw })).toMatchObject({
      status: 400,
      body: { ok: false, error: 'bad_request' },
    })
    expect(await responseIds(id)).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('says it is unavailable when the spam check cannot be reached, and keeps nothing', async () => {
    const { id, slug } = await openForm(env.DB)
    vi.mocked(fetch).mockImplementation(async () => {
      throw new TypeError('network down')
    })
    expect(await call('POST', `/api/f/${slug}`, { body: envelope() })).toMatchObject({
      status: 503,
      body: { ok: false, error: 'unavailable' },
    })
    expect(await responseIds(id)).toEqual([])
    expect(logs.some((line) => line.includes('response_turnstile_unavailable'))).toBe(true)
  })

  it.each([
    'TURNSTILE_SECRET_KEY',
    'RATE_LIMIT_HMAC_KEY',
    'SITE_ORIGIN',
    'FORM_RATE_LIMITER',
    'FORM_GLOBAL_RATE_LIMITER',
    'DATA_KEY',
    'BLIND_INDEX_KEY',
  ])('fails closed without %s: unavailable, nothing kept, a code only', async (setting) => {
    const { id, slug } = await openForm(env.DB)
    expect(
      await call('POST', `/api/f/${slug}`, { body: envelope(), env: { [setting]: undefined } }),
    ).toMatchObject({ status: 503, body: { ok: false, error: 'unavailable' } })
    expect(await responseIds(id)).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
    expect(logs.some((line) => line.includes('response_env_missing'))).toBe(true)
    expect(logs.join('\n')).not.toContain('test-only-hmac-key')
  })

  it('refuses an answer longer than its question allows', async () => {
    const { id, slug } = await openForm(env.DB)
    siteverify.action = slug
    const answers = { ...trusteeAnswers(), why: 'x'.repeat(2001) }
    const reply = await call('POST', `/api/f/${slug}`, { body: envelope(1, answers) })
    expect(reply.status).toBe(422)
    expect(reply.body.issues).toMatchObject({ why: [{ rule: 'maxLength' }] })
    expect(await responseIds(id)).toEqual([])
  })

  it('answers a retry as received after the last place has been taken', async () => {
    const { id, slug } = await openForm(env.DB)
    siteverify.action = slug
    await env.DB.prepare(`UPDATE forms_forms SET response_cap = 1 WHERE id = ?`).bind(id).run()
    const sent = envelope()
    expect((await call('POST', `/api/f/${slug}`, { body: sent })).status).toBe(201)
    expect(await call('POST', `/api/f/${slug}`, { body: sent })).toMatchObject({
      status: 200,
      body: { ok: true, result: 'received' },
    })
    expect(await responseIds(id)).toHaveLength(1)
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
    // With no draft left, the builder starts its next save from the live version's revision.
    const loaded = await call('GET', `/api/admin/f/${id}`, { session: editor })
    expect(loaded.body).toMatchObject({ working: null, revision: 2 })
    expect(
      await call('PUT', `/api/admin/f/${id}/draft`, {
        session: editor,
        body: { revision: loaded.body.revision, definition: plain, settings },
      }),
    ).toMatchObject({ status: 200, body: { ok: true, revision: 3 } })
    expect(
      await call('POST', `/api/admin/f/${id}/status`, {
        session: editor,
        body: { status: 'open' },
      }),
    ).toMatchObject({ status: 200, body: { ok: true } })
  })

  it('asks a fresh passkey and the right to approve of a second approver', async () => {
    const editor = await signedIn(env.DB, { roles: ['secretary'] })
    const created = await call('POST', '/api/admin/f', {
      session: editor,
      body: { slug: sampleSlug(), settings },
    })
    const id = created.body.id as string
    await call('PUT', `/api/admin/f/${id}/draft`, {
      session: editor,
      body: { revision: 1, definition: plain, settings },
    })
    await call('POST', `/api/admin/f/${id}/publish`, { session: editor, body: { revision: 2 } })

    const stale = await signedIn(env.DB, {
      roles: ['trustee'],
      subject: 'usr_teststale',
      fresh: false,
    })
    expect(
      await call('POST', `/api/admin/f/${id}/approve`, { session: stale, body: { revision: 2 } }),
    ).toMatchObject({ status: 403, body: { data: { error: 'step_up_required' } } })
    const secretary = await signedIn(env.DB, { roles: ['secretary'], subject: 'usr_testsec' })
    expect(
      await call('POST', `/api/admin/f/${id}/approve`, {
        session: secretary,
        body: { revision: 2 },
      }),
    ).toMatchObject({ status: 403, body: { data: { error: 'forbidden' } } })
  })

  it('does not let the last editor approve, even when someone else asked', async () => {
    const editor = await signedIn(env.DB, { roles: ['secretary', 'trustee'] })
    const created = await call('POST', '/api/admin/f', {
      session: editor,
      body: { slug: sampleSlug(), settings },
    })
    const id = created.body.id as string
    await call('PUT', `/api/admin/f/${id}/draft`, {
      session: editor,
      body: { revision: 1, definition: plain, settings },
    })
    const asker = await signedIn(env.DB, { roles: ['secretary'], subject: 'usr_testasker' })
    expect(
      await call('POST', `/api/admin/f/${id}/publish`, { session: asker, body: { revision: 2 } }),
    ).toMatchObject({ status: 200, body: { result: 'awaiting_approval' } })
    expect(
      await call('POST', `/api/admin/f/${id}/approve`, { session: editor, body: { revision: 2 } }),
    ).toMatchObject({ status: 403, body: { error: 'same_person' } })
    const other = await signedIn(env.DB, { roles: ['trustee'], subject: 'usr_testother' })
    expect(
      await call('POST', `/api/admin/f/${id}/approve`, { session: other, body: { revision: 2 } }),
    ).toMatchObject({ status: 200, body: { result: 'published' } })
  })

  it('withdraws a version waiting for approval once', async () => {
    const editor = await signedIn(env.DB, { roles: ['secretary'] })
    const created = await call('POST', '/api/admin/f', {
      session: editor,
      body: { slug: sampleSlug(), settings },
    })
    const id = created.body.id as string
    await call('PUT', `/api/admin/f/${id}/draft`, {
      session: editor,
      body: { revision: 1, definition: plain, settings },
    })
    await call('POST', `/api/admin/f/${id}/publish`, { session: editor, body: { revision: 2 } })
    expect(await call('POST', `/api/admin/f/${id}/withdraw`, { session: editor })).toMatchObject({
      status: 200,
      body: { ok: true },
    })
    expect(await call('POST', `/api/admin/f/${id}/withdraw`, { session: editor })).toMatchObject({
      status: 409,
      body: { ok: false, error: 'not_pending' },
    })
    // Taking it back clears who asked, so who took it back is on record, once (SRV-11).
    const withdrawn = await env.DB.prepare(
      `SELECT actor FROM audit_log WHERE action = 'withdraw_form_version' AND target_table = 'forms_forms' AND target_id = ?`,
    )
      .bind(id)
      .all<{ actor: string }>()
    expect(withdrawn.results).toEqual([{ actor: TEST_ACTOR }])
  })

  it('does not let anyone who saved any revision approve it (SRV-03)', async () => {
    // A holds both roles and writes the change; B, another secretary, makes a small save and asks.
    const author = await signedIn(env.DB, { roles: ['secretary', 'trustee'] })
    const created = await call('POST', '/api/admin/f', {
      session: author,
      body: { slug: sampleSlug(), settings },
    })
    const id = created.body.id as string
    await call('PUT', `/api/admin/f/${id}/draft`, {
      session: author,
      body: { revision: 1, definition: plain, settings },
    })
    const colleague = await signedIn(env.DB, { roles: ['secretary'], subject: 'usr_testcolleague' })
    expect(
      await call('PUT', `/api/admin/f/${id}/draft`, {
        session: colleague,
        body: { revision: 2, definition: plain, settings },
      }),
    ).toMatchObject({ status: 200, body: { revision: 3 } })
    expect(
      await call('POST', `/api/admin/f/${id}/publish`, {
        session: colleague,
        body: { revision: 3 },
      }),
    ).toMatchObject({ status: 200, body: { result: 'awaiting_approval' } })
    expect(
      await call('POST', `/api/admin/f/${id}/approve`, { session: author, body: { revision: 3 } }),
    ).toMatchObject({ status: 403, body: { error: 'same_person' } })
    // Withdrawing and asking again does not forget who wrote it.
    await call('POST', `/api/admin/f/${id}/withdraw`, { session: colleague })
    await call('POST', `/api/admin/f/${id}/publish`, { session: colleague, body: { revision: 4 } })
    expect(
      await call('POST', `/api/admin/f/${id}/approve`, { session: author, body: { revision: 4 } }),
    ).toMatchObject({ status: 403, body: { error: 'same_person' } })
    const trustee = await signedIn(env.DB, { roles: ['trustee'], subject: 'usr_testtrustee' })
    expect(
      await call('POST', `/api/admin/f/${id}/approve`, { session: trustee, body: { revision: 4 } }),
    ).toMatchObject({ status: 200, body: { result: 'published' } })
  })

  it('lets a trustee-only approver see the pending version and approve exactly it (SRV-02)', async () => {
    const editor = await signedIn(env.DB, { roles: ['secretary'] })
    const created = await call('POST', '/api/admin/f', {
      session: editor,
      body: { slug: sampleSlug(), settings },
    })
    const id = created.body.id as string
    await call('PUT', `/api/admin/f/${id}/draft`, {
      session: editor,
      body: { revision: 1, definition: plain, settings },
    })
    // A form with only a draft, which is not the trustee's to see.
    const other = await call('POST', '/api/admin/f', {
      session: editor,
      body: { slug: sampleSlug(), settings },
    })
    const trustee = await signedIn(env.DB, { roles: ['trustee'], subject: 'usr_testtrustee' })
    const draftOnly = await call('GET', `/api/admin/f/${id}`, { session: trustee })
    expect(draftOnly).toMatchObject({ status: 404, body: { data: { error: 'not_found' } } })

    await call('POST', `/api/admin/f/${id}/publish`, { session: editor, body: { revision: 2 } })

    const list = await call('GET', '/api/admin/f', { session: trustee })
    expect(list.status).toBe(200)
    expect(list.body.canCreate).toBe(false)
    const listed = (list.body.forms as { id: string }[]).map((f) => f.id)
    expect(listed).toContain(id)
    expect(listed).not.toContain(other.body.id)
    // A reviewer who may not read responses is never told when any arrived (Ezra, #388).
    for (const form of list.body.forms as Record<string, unknown>[])
      expect(form).not.toHaveProperty('oldestWaitingAt')
    for (const form of list.body.forms as Record<string, unknown>[])
      expect(form).not.toHaveProperty('oldestUnrepliedAt')

    const loaded = await call('GET', `/api/admin/f/${id}`, { session: trustee })
    expect(loaded).toMatchObject({
      status: 200,
      body: {
        ok: true,
        working: { state: 'pending', definition: plain },
        revision: 2,
        problems: { publishable: true },
        can: { edit: false, publish: false, approve: true },
      },
    })

    // Reading is all the trustee may do to it besides approving.
    for (const [method, path, body] of [
      ['PUT', `/api/admin/f/${id}/draft`, { revision: 2, definition: plain, settings }],
      ['POST', `/api/admin/f/${id}/withdraw`, undefined],
      ['POST', `/api/admin/f/${id}/status`, { status: 'open' }],
    ] as const)
      expect(await call(method, path, { session: trustee, body }), path).toMatchObject({
        status: 403,
        body: { data: { error: 'forbidden' } },
      })

    expect(
      await call('POST', `/api/admin/f/${id}/approve`, {
        session: trustee,
        body: { revision: loaded.body.revision },
      }),
    ).toMatchObject({ status: 200, body: { ok: true, result: 'published', number: 1 } })
    // Afterwards they still see the live version, read only.
    expect(await call('GET', `/api/admin/f/${id}`, { session: trustee })).toMatchObject({
      status: 200,
      body: { live: { number: 1 }, working: null },
    })
    // A later draft stays the editors' until it is asked for.
    await call('PUT', `/api/admin/f/${id}/draft`, {
      session: editor,
      body: { revision: 2, definition: plain, settings },
    })
    expect(await call('GET', `/api/admin/f/${id}`, { session: trustee })).toMatchObject({
      status: 200,
      body: { working: null },
    })
    expect(await call('GET', `/api/admin/f/${id}`, { session: editor })).toMatchObject({
      status: 200,
      body: { working: { state: 'draft' }, can: { edit: true, publish: true, approve: false } },
    })
  })

  it.each([['treasurer'], ['central_team']] as const)(
    'refuses every builder route to a %s',
    async (role) => {
      const { id } = await openForm(env.DB)
      const session = await signedIn(env.DB, { roles: [role], subject: `usr_test${role}` })
      const routes: [string, string, unknown][] = [
        ['POST', '/api/admin/f', { slug: sampleSlug(), settings }],
        ['PUT', `/api/admin/f/${id}/draft`, { revision: 1, definition: plain, settings }],
        ['POST', `/api/admin/f/${id}/publish`, { revision: 1 }],
        ['POST', `/api/admin/f/${id}/approve`, { revision: 1 }],
        ['POST', `/api/admin/f/${id}/status`, { status: 'closed' }],
        ['POST', `/api/admin/f/${id}/withdraw`, undefined],
        ['PUT', `/api/admin/f/${id}/window`, { opensAt: null, closesAt: null, responseCap: 1 }],
      ]
      for (const [method, path, body] of routes)
        expect(await call(method, path, { session, body }), `${method} ${path}`).toMatchObject({
          status: 403,
          body: { data: { error: 'forbidden' } },
        })
      expect((await findOpen(id)).status).toBe('open')
    },
  )

  it('sets when a form opens and closes and its cap, checks each, and audits the change (#225)', async () => {
    const { id, slug } = await openForm(env.DB)
    const secretary = await signedIn(env.DB, { roles: ['secretary'], subject: 'usr_testwindow' })
    const put = (body: unknown) =>
      call('PUT', `/api/admin/f/${id}/window`, { session: secretary, body })
    const now = Math.floor(Date.now() / 1000)
    const day = 24 * 60 * 60
    const window = { opensAt: now - day, closesAt: now + 30 * day, responseCap: 2 }

    expect(await put(window)).toMatchObject({ status: 200, body: { ok: true } })
    expect(await findForm(env.DB, id)).toMatchObject({
      opensAt: window.opensAt,
      closesAt: window.closesAt,
      responseCap: 2,
    })
    const audited = await env.DB.prepare(
      `SELECT count(*) AS n FROM audit_log WHERE action = 'set_form_window' AND target_id = ?`,
    )
      .bind(id)
      .first<{ n: number }>()
    expect(audited?.n).toBe(1)

    // The public form follows the window and the cap.
    siteverify.action = slug
    expect((await call('POST', `/api/f/${slug}`, { body: envelope() })).status).toBe(201)
    expect((await call('POST', `/api/f/${slug}`, { body: envelope() })).status).toBe(201)
    expect(await call('POST', `/api/f/${slug}`, { body: envelope() })).toMatchObject({
      body: { ok: false, error: 'full' },
    })

    for (const [body, error] of [
      [{ ...window, responseCap: 1 }, 'cap_below_count'],
      [{ ...window, closesAt: now - 60 }, 'closes_in_past'],
      [{ ...window, opensAt: now + 40 * day }, 'closes_before_opens'],
      [{ ...window, responseCap: 0 }, 'invalid'],
      [{ ...window, responseCap: 2.5 }, 'invalid'],
      [{ ...window, opensAt: '2027-01-01' }, 'invalid'],
      [{ ...window, closesAt: now + 5 * 366 * day }, 'invalid'],
      [{ opensAt: null, closesAt: null }, 'invalid'],
      [[1, 2, 3], 'invalid'],
    ] as const)
      expect(await put(body), JSON.stringify(body)).toMatchObject({
        status: 422,
        body: { ok: false, error },
      })
    // Nothing refused changed the form or wrote to the log.
    expect(await findForm(env.DB, id)).toMatchObject({ responseCap: 2 })
    const after = await env.DB.prepare(
      `SELECT count(*) AS n FROM audit_log WHERE action = 'set_form_window' AND target_id = ?`,
    )
      .bind(id)
      .first<{ n: number }>()
    expect(after?.n).toBe(1)

    expect(await put({ opensAt: now + day, closesAt: null, responseCap: null })).toMatchObject({
      status: 200,
    })
    expect(await call('GET', `/api/f/${slug}`)).toMatchObject({ body: { ok: false } })
    expect(
      await call('PUT', `/api/admin/f/made-up-form/window`, {
        session: secretary,
        body: { opensAt: null, closesAt: null, responseCap: null },
      }),
    ).toMatchObject({ status: 404 })
  })

  it('re-dates kept applications when the round’s close moves or the form closes early (#225)', async () => {
    const { id, slug } = await openForm(env.DB)
    const secretary = await signedIn(env.DB, { roles: ['secretary'], subject: 'usr_testredate' })
    const put = (closesAt: number | null) =>
      call('PUT', `/api/admin/f/${id}/window`, {
        session: secretary,
        body: { opensAt: null, closesAt, responseCap: null },
      })
    const day = 24 * 60 * 60
    // The last day of a month at a set time, so the date must clamp as addMonths does: 31 August
    // plus 6 months is 29 February 2028.
    const longWindow = Date.UTC(2027, 7, 31, 13, 45) / 1000
    expect(await put(longWindow)).toMatchObject({ status: 200 })
    siteverify.action = slug
    expect((await call('POST', `/api/f/${slug}`, { body: envelope() })).status).toBe(201)
    expect((await call('POST', `/api/f/${slug}`, { body: envelope() })).status).toBe(201)
    const [waiting, told] = await responseIds(id)
    // One outcome already told: its date counts from that, and nothing here moves it.
    await env.DB.prepare(
      `UPDATE forms_responses SET decided_at = received_at, outcome_told_at = received_at,
           delete_after = 3000000000
       WHERE id = ?`,
    )
      .bind(told)
      .run()
    const row = () =>
      env.DB.prepare(`SELECT received_at, delete_after FROM forms_responses WHERE id = ?`)
        .bind(waiting)
        .first<{ received_at: number; delete_after: number }>()
    const toldDate = async () =>
      (
        await env.DB.prepare(`SELECT delete_after FROM forms_responses WHERE id = ?`)
          .bind(told)
          .first<{ delete_after: number }>()
      )?.delete_after
    expect((await row())?.delete_after).toBe(addMonths(longWindow, 6))

    // A window corrected to a shorter one brings the date forward.
    const shorter = Date.UTC(2027, 11, 31, 9, 30) / 1000
    expect(await put(shorter)).toMatchObject({ status: 200 })
    expect((await row())?.delete_after).toBe(addMonths(shorter, 6))
    expect(addMonths(shorter, 6)).toBe(Date.UTC(2028, 5, 30, 9, 30) / 1000)

    // No closing time: counted from receipt.
    expect(await put(null)).toMatchObject({ status: 200 })
    const received = (await row())!.received_at
    expect((await row())?.delete_after).toBe(addMonths(received, 6))

    // Closing the form early ends the round now. Opening it again never moves a date later, since
    // the closing time may by then be the next round's (Ezra, #225).
    const later = Math.floor(Date.now() / 1000) + 30 * day
    expect(await put(later)).toMatchObject({ status: 200 })
    const before = Math.floor(Date.now() / 1000)
    expect(
      (
        await call('POST', `/api/admin/f/${id}/status`, {
          session: secretary,
          body: { status: 'closed' },
        })
      ).status,
    ).toBe(200)
    const after = Math.floor(Date.now() / 1000)
    const closedDate = (await row())!.delete_after
    expect(closedDate).toBeGreaterThanOrEqual(addMonths(Math.max(received, before), 6))
    expect(closedDate).toBeLessThanOrEqual(addMonths(after, 6))
    expect(
      (
        await call('POST', `/api/admin/f/${id}/status`, {
          session: secretary,
          body: { status: 'open' },
        })
      ).status,
    ).toBe(200)
    expect((await row())?.delete_after).toBe(closedDate)
    expect(await toldDate()).toBe(3000000000)
  })

  it('leaves a closed form’s dates alone on a later window change or a second close (#225)', async () => {
    const { id, slug } = await openForm(env.DB)
    const day = 24 * 60 * 60
    const t0 = Math.floor(Date.now() / 1000) + day
    expect(
      await setWindow(
        env.DB,
        id,
        { opensAt: null, closesAt: t0 + 60 * day, responseCap: null },
        EDITOR,
        t0 - day,
      ),
    ).toEqual({ ok: true })
    siteverify.action = slug
    expect((await call('POST', `/api/f/${slug}`, { body: envelope() })).status).toBe(201)
    const [waiting] = await responseIds(id)
    const date = async () =>
      (
        await env.DB.prepare(`SELECT delete_after FROM forms_responses WHERE id = ?`)
          .bind(waiting)
          .first<{ delete_after: number }>()
      )?.delete_after
    // Closed early at t0: the round ended then.
    expect(await setStatus(env.DB, id, 'closed', EDITOR, t0)).toBe('ok')
    expect(await date()).toBe(addMonths(t0, 6))
    // The same window saved again, the next round's dates set, the closing time cleared, and a
    // second close: none of them moves the round's close.
    const same = { opensAt: null, closesAt: t0 + 60 * day, responseCap: null }
    expect(await setWindow(env.DB, id, same, EDITOR, t0 + 40 * day)).toEqual({ ok: true })
    expect(await date()).toBe(addMonths(t0, 6))
    expect(
      await setWindow(
        env.DB,
        id,
        { opensAt: t0 + 90 * day, closesAt: t0 + 120 * day, responseCap: null },
        EDITOR,
        t0 + 45 * day,
      ),
    ).toEqual({ ok: true })
    expect(await date()).toBe(addMonths(t0, 6))
    expect(await setStatus(env.DB, id, 'closed', EDITOR, t0 + 50 * day)).toBe('ok')
    expect(await date()).toBe(addMonths(t0, 6))
    expect(
      await setWindow(
        env.DB,
        id,
        { opensAt: null, closesAt: null, responseCap: null },
        EDITOR,
        t0 + 30 * day,
      ),
    ).toEqual({ ok: true })
    expect(await date()).toBe(addMonths(t0, 6))
    // Opening it again with no closing time may only bring the date earlier: to receipt.
    expect(await setStatus(env.DB, id, 'open', EDITOR, t0 + 55 * day)).toBe('ok')
    const received = (await env.DB.prepare(`SELECT received_at FROM forms_responses WHERE id = ?`)
      .bind(waiting)
      .first<{ received_at: number }>())!.received_at
    expect(await date()).toBe(addMonths(received, 6))
  })

  it('keeps a finished round’s dates when the form is set up for the next round (#225)', async () => {
    const day = 24 * 60 * 60
    const t0 = Math.floor(Date.now() / 1000) + day
    const roundOne = async () => {
      const { id, slug } = await openForm(env.DB)
      expect(
        await setWindow(
          env.DB,
          id,
          { opensAt: null, closesAt: t0 + 10 * day, responseCap: null },
          EDITOR,
          t0 - day,
        ),
      ).toEqual({ ok: true })
      siteverify.action = slug
      expect((await call('POST', `/api/f/${slug}`, { body: envelope() })).status).toBe(201)
      const [waiting] = await responseIds(id)
      const date = async () =>
        (
          await env.DB.prepare(`SELECT delete_after FROM forms_responses WHERE id = ?`)
            .bind(waiting)
            .first<{ delete_after: number }>()
        )?.delete_after
      return { id, date }
    }
    const nextRound = { opensAt: t0 + 60 * day, closesAt: t0 + 90 * day, responseCap: null }
    const moved = { opensAt: null, closesAt: t0 + 120 * day, responseCap: null }

    // A: the round ends at its closing time, with the form still marked open.
    const a = await roundOne()
    expect(await a.date()).toBe(addMonths(t0 + 10 * day, 6))
    expect(await setWindow(env.DB, a.id, nextRound, EDITOR, t0 + 30 * day)).toEqual({ ok: true })
    expect(await a.date()).toBe(addMonths(t0 + 10 * day, 6))
    // Moving the next round's close while it runs leaves the last round's response alone too.
    expect(await setWindow(env.DB, a.id, moved, EDITOR, t0 + 65 * day)).toEqual({ ok: true })
    expect(await a.date()).toBe(addMonths(t0 + 10 * day, 6))

    // B: closed early, the next round's dates set, then opened for it.
    const b = await roundOne()
    expect(await setStatus(env.DB, b.id, 'closed', EDITOR, t0)).toBe('ok')
    expect(await b.date()).toBe(addMonths(t0, 6))
    expect(await setWindow(env.DB, b.id, nextRound, EDITOR, t0 + 30 * day)).toEqual({ ok: true })
    expect(await setStatus(env.DB, b.id, 'open', EDITOR, t0 + 60 * day)).toBe('ok')
    expect(await b.date()).toBe(addMonths(t0, 6))
    expect(await setWindow(env.DB, b.id, moved, EDITOR, t0 + 65 * day)).toEqual({ ok: true })
    expect(await b.date()).toBe(addMonths(t0, 6))
  })

  it('keeps a finished round’s receipt dates when the next round gets a closing time (#225)', async () => {
    const day = 24 * 60 * 60
    const t0 = Math.floor(Date.now() / 1000) + day
    const nextClose = { opensAt: null, closesAt: t0 + 90 * day, responseCap: null }
    const roundOne = async (closesAt: number | null) => {
      const { id, slug } = await openForm(env.DB)
      const window = { opensAt: null, closesAt, responseCap: null }
      expect(await setWindow(env.DB, id, window, EDITOR, t0 - day)).toEqual({ ok: true })
      siteverify.action = slug
      expect((await call('POST', `/api/f/${slug}`, { body: envelope() })).status).toBe(201)
      const row = () =>
        env.DB.prepare(`SELECT received_at, delete_after FROM forms_responses WHERE form_id = ?`)
          .bind(id)
          .first<{ received_at: number; delete_after: number }>()
      return { id, row }
    }

    // S1: no closing time, closed, opened again, then the new round is given a closing time.
    const s1 = await roundOne(null)
    const received = (await s1.row())!.received_at
    expect(await setStatus(env.DB, s1.id, 'closed', EDITOR, t0 + 10 * day)).toBe('ok')
    expect((await s1.row())?.delete_after).toBe(addMonths(received, 6))
    expect(await setStatus(env.DB, s1.id, 'open', EDITOR, t0 + 60 * day)).toBe('ok')
    expect(await setWindow(env.DB, s1.id, nextClose, EDITOR, t0 + 65 * day)).toEqual({ ok: true })
    expect((await s1.row())?.delete_after).toBe(addMonths(received, 6))

    // S1b: closed early, the closing time cleared, opened again (which brings the date earlier, to
    // receipt), then the new round is given a closing time.
    const s1b = await roundOne(t0 + 10 * day)
    expect(await setStatus(env.DB, s1b.id, 'closed', EDITOR, t0)).toBe('ok')
    expect((await s1b.row())?.delete_after).toBe(addMonths(t0, 6))
    const cleared = { opensAt: null, closesAt: null, responseCap: null }
    expect(await setWindow(env.DB, s1b.id, cleared, EDITOR, t0 + 30 * day)).toEqual({ ok: true })
    expect(await setStatus(env.DB, s1b.id, 'open', EDITOR, t0 + 60 * day)).toBe('ok')
    const receivedB = (await s1b.row())!.received_at
    expect((await s1b.row())?.delete_after).toBe(addMonths(receivedB, 6))
    expect(await setWindow(env.DB, s1b.id, nextClose, EDITOR, t0 + 65 * day)).toEqual({ ok: true })
    expect((await s1b.row())?.delete_after).toBe(addMonths(receivedB, 6))

    // The round now running still moves with its closing time: a response it receives is dated
    // from that close, and follows it when the close moves.
    await env.DB.prepare(`UPDATE forms_forms SET round_started_at = ? WHERE id = ?`)
      .bind(receivedB - 1, s1b.id)
      .run()
    await env.DB.prepare(`UPDATE forms_responses SET delete_after = ? WHERE form_id = ?`)
      .bind(addMonths(t0 + 90 * day, 6), s1b.id)
      .run()
    const later = { opensAt: null, closesAt: t0 + 100 * day, responseCap: null }
    expect(await setWindow(env.DB, s1b.id, later, EDITOR, t0 + 70 * day)).toEqual({ ok: true })
    expect((await s1b.row())?.delete_after).toBe(addMonths(t0 + 100 * day, 6))
  })

  it('refuses a cap that a response arriving meanwhile has passed, and changes nothing (#225)', async () => {
    const { id, slug } = await openForm(env.DB)
    siteverify.action = slug
    expect((await call('POST', `/api/f/${slug}`, { body: envelope() })).status).toBe(201)
    const audits = async () =>
      (
        await env.DB.prepare(
          `SELECT count(*) AS n FROM audit_log WHERE action = 'set_form_window' AND target_id = ?`,
        )
          .bind(id)
          .first<{ n: number }>()
      )?.n
    // A response is kept between setWindow's read (count 1, so a cap of 1 passes) and its batch.
    const racing = new Proxy(env.DB, {
      get(target, key) {
        if (key === 'batch')
          return async (statements: D1PreparedStatement[]) => {
            await target
              .prepare(`UPDATE forms_forms SET response_count = response_count + 1 WHERE id = ?`)
              .bind(id)
              .run()
            return target.batch(statements)
          }
        const value = Reflect.get(target, key)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
    const now = Math.floor(Date.now() / 1000)
    expect(
      await setWindow(
        racing,
        id,
        { opensAt: null, closesAt: now + 86_400, responseCap: 1 },
        EDITOR,
      ),
    ).toEqual({ ok: false, error: 'cap_below_count' })
    expect(await findForm(env.DB, id)).toMatchObject({
      closesAt: null,
      responseCap: null,
      responseCount: 2,
    })
    expect(await audits()).toBe(0)
    // The window did not change, so the kept response is not re-dated to the refused closing time.
    const kept = await env.DB.prepare(
      `SELECT received_at, delete_after FROM forms_responses WHERE form_id = ?`,
    )
      .bind(id)
      .first<{ received_at: number; delete_after: number }>()
    expect(kept?.delete_after).toBe(addMonths(kept!.received_at, 6))
  })

  it('keeps a finished round’s dates when month-end clamping makes two closes look alike (#225)', async () => {
    const hour = 60 * 60
    const day = 24 * hour
    const august30 = Date.UTC(2027, 7, 30, 12) / 1000
    const august31 = Date.UTC(2027, 7, 31, 12) / 1000
    // Both give 29 February 2028 at 12:00, six months on.
    expect(addMonths(august30, 6)).toBe(addMonths(august31, 6))
    const roundOne = async (closesAt: number, receivedAt: number) => {
      const { id, slug } = await openForm(env.DB)
      const window = { opensAt: null, closesAt, responseCap: null }
      expect(await setWindow(env.DB, id, window, EDITOR, receivedAt - day)).toEqual({ ok: true })
      siteverify.action = slug
      expect((await call('POST', `/api/f/${slug}`, { body: envelope() })).status).toBe(201)
      // As if it arrived at `receivedAt`, dated as receipt would have dated it then.
      await env.DB.prepare(
        `UPDATE forms_responses SET received_at = ?, delete_after = ? WHERE form_id = ?`,
      )
        .bind(receivedAt, addMonths(Math.max(receivedAt, closesAt), 6), id)
        .run()
      const date = async () =>
        (
          await env.DB.prepare(`SELECT delete_after FROM forms_responses WHERE form_id = ?`)
            .bind(id)
            .first<{ delete_after: number }>()
        )?.delete_after
      return { id, date }
    }

    // CLAMP2: the round ends at 30 August; the next round closes 31 August and is then extended.
    const two = await roundOne(august30, august30 - day)
    const ended = addMonths(august30, 6)
    expect(await two.date()).toBe(ended)
    const next = { opensAt: null, closesAt: august31, responseCap: null }
    expect(await setWindow(env.DB, two.id, next, EDITOR, august30 + hour)).toEqual({ ok: true })
    const extended = { opensAt: null, closesAt: august31 + 60 * day, responseCap: null }
    expect(await setWindow(env.DB, two.id, extended, EDITOR, august30 + 2 * hour)).toEqual({
      ok: true,
    })
    expect(await two.date()).toBe(ended)

    // CLAMP1: a response on 30 August, dated from its round's close of 31 August (the same date as
    // its receipt would give); the closing time is cleared, then a new one is set.
    const one = await roundOne(august31, august30)
    expect(await one.date()).toBe(addMonths(august31, 6))
    const cleared = { opensAt: null, closesAt: null, responseCap: null }
    expect(await setWindow(env.DB, one.id, cleared, EDITOR, august31 + day)).toEqual({ ok: true })
    const later = { opensAt: null, closesAt: august31 + 100 * day, responseCap: null }
    expect(await setWindow(env.DB, one.id, later, EDITOR, august31 + 2 * day)).toEqual({ ok: true })
    expect(await one.date()).toBe(addMonths(august31, 6))
  })

  it('re-dates the first round, with no start recorded, and keeps a start when opened again (#225)', async () => {
    const { id, slug } = await openForm(env.DB)
    const now = Math.floor(Date.now() / 1000)
    const first = now + 30 * 86_400
    expect(
      await setWindow(
        env.DB,
        id,
        { opensAt: null, closesAt: first, responseCap: null },
        EDITOR,
        now,
      ),
    ).toEqual({ ok: true })
    siteverify.action = slug
    expect((await call('POST', `/api/f/${slug}`, { body: envelope() })).status).toBe(201)
    const date = async () =>
      (
        await env.DB.prepare(`SELECT delete_after FROM forms_responses WHERE form_id = ?`)
          .bind(id)
          .first<{ delete_after: number }>()
      )?.delete_after
    // Opening a form that is already open starts no new round: the response still follows its close.
    expect(await setStatus(env.DB, id, 'open', EDITOR, now + 3600)).toBe('ok')
    const second = now + 40 * 86_400
    expect(
      await setWindow(
        env.DB,
        id,
        { opensAt: null, closesAt: second, responseCap: null },
        EDITOR,
        now + 7200,
      ),
    ).toEqual({ ok: true })
    expect(await date()).toBe(addMonths(second, 6))
    // A form with no start recorded (as every form before 0026) is in its first round.
    await env.DB.prepare(`UPDATE forms_forms SET round_started_at = NULL WHERE id = ?`)
      .bind(id)
      .run()
    const third = now + 50 * 86_400
    expect(
      await setWindow(
        env.DB,
        id,
        { opensAt: null, closesAt: third, responseCap: null },
        EDITOR,
        now + 7200,
      ),
    ).toEqual({ ok: true })
    expect(await date()).toBe(addMonths(third, 6))
  })

  it('gives a running round with no closing time one, and re-dates its responses (#225)', async () => {
    const { id, slug } = await openForm(env.DB)
    siteverify.action = slug
    expect((await call('POST', `/api/f/${slug}`, { body: envelope() })).status).toBe(201)
    const row = await env.DB.prepare(
      `SELECT received_at, delete_after FROM forms_responses WHERE form_id = ?`,
    )
      .bind(id)
      .first<{ received_at: number; delete_after: number }>()
    expect(row?.delete_after).toBe(addMonths(row!.received_at, 6))
    const now = Math.floor(Date.now() / 1000)
    const closesAt = now + 30 * 86_400
    expect(
      await setWindow(env.DB, id, { opensAt: null, closesAt, responseCap: null }, EDITOR, now),
    ).toEqual({ ok: true })
    const after = await env.DB.prepare(`SELECT delete_after FROM forms_responses WHERE form_id = ?`)
      .bind(id)
      .first<{ delete_after: number }>()
    expect(after?.delete_after).toBe(addMonths(closesAt, 6))
  })

  it('refuses a window save that another one beat, and changes nothing (#225)', async () => {
    const { id, slug } = await openForm(env.DB)
    const now = Math.floor(Date.now() / 1000)
    const first = now + 30 * 86_400
    expect(
      await setWindow(
        env.DB,
        id,
        { opensAt: null, closesAt: first, responseCap: null },
        EDITOR,
        now,
      ),
    ).toEqual({ ok: true })
    siteverify.action = slug
    expect((await call('POST', `/api/f/${slug}`, { body: envelope() })).status).toBe(201)
    const audits = async () =>
      (
        await env.DB.prepare(
          `SELECT count(*) AS n FROM audit_log WHERE action = 'set_form_window' AND target_id = ?`,
        )
          .bind(id)
          .first<{ n: number }>()
      )?.n
    const before = await audits()
    // Another save moves the close to `other` between this save's read and its batch.
    const other = now + 60 * 86_400
    const racing = new Proxy(env.DB, {
      get(target, key) {
        if (key === 'batch')
          return async (statements: D1PreparedStatement[]) => {
            await target
              .prepare(`UPDATE forms_forms SET closes_at = ? WHERE id = ?`)
              .bind(other, id)
              .run()
            await target
              .prepare(`UPDATE forms_responses SET delete_after = ? WHERE form_id = ?`)
              .bind(addMonths(other, 6), id)
              .run()
            return target.batch(statements)
          }
        const value = Reflect.get(target, key)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
    expect(
      await setWindow(
        racing,
        id,
        { opensAt: null, closesAt: now + 10 * 86_400, responseCap: null },
        EDITOR,
        now,
      ),
    ).toEqual({ ok: false, error: 'changed' })
    expect(await findForm(env.DB, id)).toMatchObject({ closesAt: other })
    const kept = await env.DB.prepare(`SELECT delete_after FROM forms_responses WHERE form_id = ?`)
      .bind(id)
      .first<{ delete_after: number }>()
    expect(kept?.delete_after).toBe(addMonths(other, 6))
    expect(await audits()).toBe(before)
  })

  it('re-dates nothing when a close loses a race to another (#225)', async () => {
    const { id, slug } = await openForm(env.DB)
    const now = Math.floor(Date.now() / 1000)
    const closesAt = now + 30 * 86_400
    expect(
      await setWindow(env.DB, id, { opensAt: null, closesAt, responseCap: null }, EDITOR, now),
    ).toEqual({ ok: true })
    siteverify.action = slug
    expect((await call('POST', `/api/f/${slug}`, { body: envelope() })).status).toBe(201)
    // Another close lands between setStatus's read (still open) and its batch.
    const racing = new Proxy(env.DB, {
      get(target, key) {
        if (key === 'batch')
          return async (statements: D1PreparedStatement[]) => {
            await target
              .prepare(`UPDATE forms_forms SET status = 'closed' WHERE id = ?`)
              .bind(id)
              .run()
            return target.batch(statements)
          }
        const value = Reflect.get(target, key)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
    expect(await setStatus(racing, id, 'closed', EDITOR, now + 86_400)).toBe('ok')
    const kept = await env.DB.prepare(`SELECT delete_after FROM forms_responses WHERE form_id = ?`)
      .bind(id)
      .first<{ delete_after: number }>()
    expect(kept?.delete_after).toBe(addMonths(closesAt, 6))
  })

  it('leaves dates alone on a form whose purpose does not count from the round’s close (#225)', async () => {
    const { id, slug } = await openForm(env.DB, {
      definition: sayHello,
      settings: sayHelloSettings,
    })
    siteverify.action = slug
    const answers = {
      call_name: 'Sample Fox',
      respondent: 'Sample.Fox@example.org',
      message: 'A made-up message for a test.',
    }
    expect((await call('POST', `/api/f/${slug}`, { body: envelope(1, answers) })).status).toBe(201)
    const known = Math.floor(Date.now() / 1000) + 400 * 86_400
    await env.DB.prepare(`UPDATE forms_responses SET delete_after = ? WHERE form_id = ?`)
      .bind(known, id)
      .run()
    const date = async () =>
      (
        await env.DB.prepare(`SELECT delete_after FROM forms_responses WHERE form_id = ?`)
          .bind(id)
          .first<{ delete_after: number }>()
      )?.delete_after
    const now = Math.floor(Date.now() / 1000)
    expect(
      await setWindow(
        env.DB,
        id,
        { opensAt: null, closesAt: now + 30 * 86_400, responseCap: null },
        EDITOR,
        now,
      ),
    ).toEqual({ ok: true })
    expect(await date()).toBe(known)
    expect(await setStatus(env.DB, id, 'closed', EDITOR, now)).toBe('ok')
    expect(await date()).toBe(known)
    expect(await setStatus(env.DB, id, 'open', EDITOR, now)).toBe('ok')
    expect(await date()).toBe(known)
  })

  it('leaves a response already past its date for the deletion job (#225)', async () => {
    const { id, slug } = await openForm(env.DB)
    siteverify.action = slug
    expect((await call('POST', `/api/f/${slug}`, { body: envelope() })).status).toBe(201)
    // Its date passes a minute after it arrives; the window is set an hour later.
    await env.DB.prepare(
      `UPDATE forms_responses SET delete_after = received_at + 60 WHERE form_id = ?`,
    )
      .bind(id)
      .run()
    const { received_at: received } = (await env.DB.prepare(
      `SELECT received_at FROM forms_responses WHERE form_id = ?`,
    )
      .bind(id)
      .first<{ received_at: number }>())!
    const now = received + 3600
    const past = received + 60
    expect(
      await setWindow(
        env.DB,
        id,
        { opensAt: null, closesAt: now + 30 * 86_400, responseCap: null },
        EDITOR,
        now,
      ),
    ).toEqual({ ok: true })
    const kept = await env.DB.prepare(`SELECT delete_after FROM forms_responses WHERE form_id = ?`)
      .bind(id)
      .first<{ delete_after: number }>()
    expect(kept?.delete_after).toBe(past)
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
    expect(one.body).toMatchObject({
      ok: true,
      response: { address: 'sample.fox@example.org' },
      // The keeping time follows the response's own version, which the screen shows controls for.
      version: { number: 1, retentionBase: 'outcome_told' },
    })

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

describe('admin routes for each P4 role (#165)', () => {
  // The permissions that let someone past each route's first check. A route that then needs more
  // (a reader role on the form, a second permission) refuses later, with its own code. The ids are
  // made up, so a person let in meets a 404 or a refusal of the body, never a change.
  const FORM = '00000000-0000-4000-8000-0000000000f1'
  const RESPONSE = '00000000-0000-4000-8000-0000000000f2'
  const REVIEW = '00000000-0000-4000-8000-0000000000f3'
  const gates: [string, string, Permission[]][] = [
    ['GET', '/api/admin/f', ['forms.edit', 'forms.review']],
    ['POST', '/api/admin/f', ['forms.create']],
    ['GET', `/api/admin/f/${FORM}`, ['forms.edit', 'forms.review']],
    ['PUT', `/api/admin/f/${FORM}/draft`, ['forms.edit']],
    ['POST', `/api/admin/f/${FORM}/publish`, ['forms.publish']],
    ['POST', `/api/admin/f/${FORM}/approve`, ['forms.approve_second']],
    ['POST', `/api/admin/f/${FORM}/status`, ['forms.publish']],
    ['POST', `/api/admin/f/${FORM}/withdraw`, ['forms.edit']],
    ['PUT', `/api/admin/f/${FORM}/window`, ['forms.publish']],
    ['GET', `/api/admin/f/${FORM}/responses`, ['submissions.read']],
    ['GET', `/api/admin/f/${FORM}/responses/export`, ['submissions.read']],
    ['GET', `/api/admin/f/${FORM}/responses/${RESPONSE}`, ['submissions.read']],
    [
      'POST',
      `/api/admin/f/${FORM}/responses/${RESPONSE}/move`,
      ['submissions.move', 'submissions.decide'],
    ],
    ['POST', `/api/admin/f/${FORM}/responses/${RESPONSE}/event`, ['submissions.move']],
    ['POST', `/api/admin/f/${FORM}/responses/${RESPONSE}/reply`, ['submissions.move']],
    ['POST', `/api/admin/f/${FORM}/responses/${RESPONSE}/delete`, ['submissions.read']],
    ['POST', `/api/admin/f/${FORM}/responses/${RESPONSE}/safeguarding`, ['submissions.read']],
    // Reviews (#196).
    ['GET', '/api/admin/f/reviews', ['submissions.read']],
    ['PUT', `/api/admin/f/${FORM}/responses/${RESPONSE}/review`, ['submissions.read']],
    ['POST', `/api/admin/f/${FORM}/responses/${RESPONSE}/review/conflict`, ['submissions.read']],
    ['POST', `/api/admin/f/${FORM}/responses/${RESPONSE}/review/release`, ['submissions.decide']],
    [
      'POST',
      `/api/admin/f/${FORM}/responses/${RESPONSE}/review/${REVIEW}/safeguarding`,
      ['submissions.read'],
    ],
  ]

  it('covers every admin forms route', () => {
    const files = Object.keys(import.meta.glob('../../../../server/api/admin/f/**/*.ts'))
    const routes = files.map((file) => {
      const [, path, method] = file.match(/server(\/api\/admin\/f.*?)(?:\/index)?\.(\w+)\.ts$/)!
      return `${method!.toUpperCase()} ${path!
        .replace('[id]', FORM)
        .replace('[rid]', RESPONSE)
        .replace('[review]', REVIEW)}`
    })
    expect(gates.map(([method, path]) => `${method} ${path}`).sort()).toEqual(routes.sort())
  })

  it.each([...p4Roles.map((role) => [role]), ['trustee', 'chair']] as P4Role[][])(
    'lets %s past only the checks its roles allow',
    async (...roles) => {
      const session = await signedIn(env.DB, { roles, subject: `usr_test${roles.join('')}` })
      const held = permissionsFor(roles)
      for (const [method, path, needs] of gates) {
        const reply = await call(method, path, { session, body: method === 'GET' ? undefined : {} })
        const code = (reply.body?.data as { error?: string } | undefined)?.error
        const refused = reply.status === 403 && code === 'forbidden'
        expect(refused, `${roles.join(' and ')}: ${method} ${path}`).toBe(
          !needs.some((p) => held.has(p)),
        )
      }
    },
  )
})

describe('admin routes on responses', () => {
  const withDecision: Definition = {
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
    workflow: {
      stages: [
        { key: 'received', name: 'Received', kind: 'pending' },
        { key: 'accepted', name: 'Accepted', kind: 'approved' },
      ],
      transitions: [
        { key: 'accept', from: 'received', to: 'accepted', label: 'Accept', who: 'staff' },
      ],
    },
  }
  const helloSettings = {
    purpose: 'say_hello',
    readers: ['central_team'],
    audience: 'anyone',
  } as const

  async function answered(
    options: Parameters<typeof openForm>[1] = {},
    answers: Record<string, unknown> = trusteeAnswers(),
  ) {
    const { id, slug } = await openForm(env.DB, options)
    siteverify.action = slug
    expect((await call('POST', `/api/f/${slug}`, { body: envelope(1, answers) })).status).toBe(201)
    const [rid] = await responseIds(id)
    return { id, rid: rid! }
  }

  it('lists each form with its purpose and how many responses are kept, never an answer (#321)', async () => {
    const { id, rid } = await answered()
    const editor = await signedIn(env.DB, { roles: ['secretary'] })
    const draft = await call('POST', '/api/admin/f', {
      session: editor,
      body: { slug: sampleSlug(), settings: helloSettings },
    })
    const listed = await call('GET', '/api/admin/f', { session: editor })
    expect(listed.status).toBe(200)
    const forms = listed.body.forms as Record<string, unknown>[]
    expect(forms.find((form) => form.id === id)).toMatchObject({
      purpose: 'trustee_application',
      kept: 1,
      responseCount: 1,
    })
    expect(forms.find((form) => form.id === draft.body.id)).toMatchObject({
      purpose: 'say_hello',
      kept: 0,
      liveVersion: null,
    })
    expect(JSON.stringify(listed.body)).not.toContain('Sample Fox')
    expect(JSON.stringify(listed.body)).not.toContain(rid)

    // Deleting a response lowers the count kept, though not the count received.
    const fresh = await signedIn(env.DB, { roles: ['secretary'], subject: 'usr_testdeleter' })
    expect(
      (await call('POST', `/api/admin/f/${id}/responses/${rid}/delete`, { session: fresh })).status,
    ).toBe(200)
    const after = (await call('GET', '/api/admin/f', { session: editor })).body.forms as Record<
      string,
      unknown
    >[]
    expect(after.find((form) => form.id === id)).toMatchObject({ kept: 0, responseCount: 1 })
  })

  it('counts as waiting only applications with no decision yet (#322)', async () => {
    const { id, rid } = await answered()
    const secretary = await signedIn(env.DB, { roles: ['secretary'] })
    const listed = async () =>
      (
        (await call('GET', '/api/admin/f', { session: secretary })).body.forms as Record<
          string,
          unknown
        >[]
      ).find((form) => form.id === id)
    const received = (
      await env.DB.prepare(`SELECT received_at FROM forms_responses WHERE id = ?`)
        .bind(rid)
        .first<{ received_at: number }>()
    )?.received_at
    // The overview's "oldest waiting" line: the UTC day the oldest undecided one arrived, never
    // its exact time (Ezra, #388).
    const day = received! - (received! % 86_400)
    expect(await listed()).toMatchObject({ kept: 1, waiting: 1, oldestWaitingAt: day })
    // Moving on without a decision leaves it waiting.
    expect(
      (
        await call('POST', `/api/admin/f/${id}/responses/${rid}/move`, {
          session: secretary,
          body: { transition: 'chat' },
        })
      ).status,
    ).toBe(200)
    expect(await listed()).toMatchObject({ kept: 1, waiting: 1 })
    // A decision sets `decided_at`, so it stops waiting but is still kept.
    expect(
      (
        await call('POST', `/api/admin/f/${id}/responses/${rid}/move`, {
          session: secretary,
          body: { transition: 'decline', reason: 'A made-up reason.' },
        })
      ).status,
    ).toBe(200)
    expect(await listed()).toMatchObject({ kept: 1, waiting: 0, oldestWaitingAt: null })
  })

  it('counts the messages still waiting for a reply, for the overview (D31)', async () => {
    const { id, rid } = await answered(
      { definition: withDecision, settings: helloSettings },
      { message: 'A made-up message.' },
    )
    const secretary = await signedIn(env.DB, { roles: ['secretary'] })
    const listed = async () =>
      (
        (await call('GET', '/api/admin/f', { session: secretary })).body.forms as Record<
          string,
          unknown
        >[]
      ).find((form) => form.id === id)
    const received = (
      await env.DB.prepare(`SELECT received_at FROM forms_responses WHERE id = ?`)
        .bind(rid)
        .first<{ received_at: number }>()
    )?.received_at
    // A day only, as for the oldest waiting for a decision (Ezra, #388).
    if (typeof received !== 'number') throw new Error('the made-up message was not stored')
    const day = received - (received % 86_400)
    expect(await listed()).toMatchObject({ kept: 1, unreplied: 1, oldestUnrepliedAt: day })
    expect(
      (
        await call('POST', `/api/admin/f/${id}/responses/${rid}/event`, {
          session: await signedIn(env.DB, { roles: ['central_team'], subject: 'usr_testteam' }),
          body: { event: 'replied' },
        })
      ).status,
    ).toBe(200)
    expect(await listed()).toMatchObject({ kept: 1, unreplied: 0, oldestUnrepliedAt: null })
  })

  it('leaves out responses past their deletion date, as the export does (#322)', async () => {
    const { id, rid } = await answered()
    const secretary = await signedIn(env.DB, { roles: ['secretary'] })
    // Past its date, but the nightly job hasn't removed it yet.
    const now = Math.floor(Date.now() / 1000)
    await env.DB.prepare(
      `UPDATE forms_responses SET received_at = ?, delete_after = ? WHERE id = ?`,
    )
      .bind(now - 120, now - 60, rid)
      .run()
    expect(await responseIds(id)).toEqual([rid])
    const forms = (await call('GET', '/api/admin/f', { session: secretary })).body.forms as Record<
      string,
      unknown
    >[]
    expect(forms.find((form) => form.id === id)).toMatchObject({
      kept: 0,
      waiting: 0,
      oldestWaitingAt: null,
      responseCount: 1,
    })
  })

  it('places a form by its live purpose until a new purpose is published (#322)', async () => {
    const { id } = await openForm(env.DB, { definition: withDecision, settings: helloSettings })
    const secretary = await signedIn(env.DB, { roles: ['secretary'] })
    const purposeOf = async () =>
      (
        (await call('GET', '/api/admin/f', { session: secretary })).body.forms as Record<
          string,
          unknown
        >[]
      ).find((form) => form.id === id)?.purpose
    expect(await purposeOf()).toBe('say_hello')

    // A draft under another purpose doesn't move the live form.
    const live = await call('GET', `/api/admin/f/${id}`, { session: secretary })
    const saved = await saveDraft(
      env.DB,
      id,
      {
        revision: live.body.revision,
        definition: trusteeApplication,
        settings: trusteeApplicationSettings,
      },
      EDITOR,
    )
    expect(saved).toMatchObject({ ok: true, problems: { publishable: true } })
    expect(await purposeOf()).toBe('say_hello')

    // Nor does asking to publish it: a change of purpose waits for a second approver.
    const revision = saved.ok ? saved.revision : 0
    expect(await requestPublish(env.DB, id, revision, EDITOR)).toMatchObject({
      ok: true,
      result: 'awaiting_approval',
    })
    expect(await purposeOf()).toBe('say_hello')

    expect(await approve(env.DB, id, revision, SECOND)).toMatchObject({ ok: true })
    expect(await purposeOf()).toBe('trustee_application')
  })

  it('refuses the list to someone who can read responses but not edit forms', async () => {
    const reader = await signedIn(env.DB, { roles: ['central_team'] })
    expect((await call('GET', '/api/admin/f', { session: reader })).status).toBe(403)
  })

  it('exports every response to a reader who may export, fresh, and records it first', async () => {
    const { id, rid } = await answered()
    const path = `/api/admin/f/${id}/responses/export`

    // Not one of the form's readers, and a reader who may not export.
    const outsider = await signedIn(env.DB, { roles: ['central_team'] })
    expect((await call('GET', path, { session: outsider })).status).toBe(404)
    const stale = await signedIn(env.DB, { roles: ['secretary'], fresh: false })
    expect(await call('GET', path, { session: stale })).toMatchObject({
      status: 403,
      body: { data: { error: 'step_up_required' } },
    })
    const exports = () =>
      env.DB.prepare(
        `SELECT actor FROM audit_log WHERE action = 'export_form_responses' AND target_table = 'forms_forms' AND target_id = ?`,
      )
        .bind(id)
        .all()
    expect((await exports()).results).toHaveLength(0)

    const secretary = await signedIn(env.DB, { roles: ['secretary'] })
    const got = await call('GET', path, { session: secretary })
    expect(got).toMatchObject({
      status: 200,
      body: {
        ok: true,
        complete: true,
        responses: [{ id: rid, address: 'sample.fox@example.org', stage: 'received' }],
      },
    })
    const body = got.body as unknown as {
      responses: { versionId: string; answers: Record<string, unknown> }[]
      versions: Record<string, { number: number }>
    }
    expect(body.responses[0]!.answers).toMatchObject({ call_name: 'Sample Fox' })
    expect(body.versions[body.responses[0]!.versionId]).toMatchObject({ number: 1 })
    // One entry, naming the form and nothing from a row.
    expect((await exports()).results).toHaveLength(1)
  })

  it('leaves out a response past its deletion date that the job has not reached yet', async () => {
    // The job runs once a day, so a response can be overdue for hours (Ezra, #195).
    const { id, rid } = await answered()
    await env.DB.prepare(
      `UPDATE forms_responses SET received_at = unixepoch() - 100, delete_after = unixepoch() - 50 WHERE id = ?`,
    )
      .bind(rid)
      .run()
    const secretary = await signedIn(env.DB, { roles: ['secretary'] })
    const got = await call('GET', `/api/admin/f/${id}/responses/export`, { session: secretary })
    expect(got).toMatchObject({ status: 200, body: { ok: true, complete: true, responses: [] } })
    expect(JSON.stringify(got.body)).not.toContain('Sample Fox')
  })

  it('treats a response past its deletion date as gone on every route that looks it up', async () => {
    // responseOf filters on delete_after, so the detail read and a move find nothing before the
    // daily job runs (Kit, #347).
    const { id, rid } = await answered()
    await env.DB.prepare(
      `UPDATE forms_responses SET received_at = unixepoch() - 100, delete_after = unixepoch() - 1 WHERE id = ?`,
    )
      .bind(rid)
      .run()
    const secretary = await signedIn(env.DB, { roles: ['secretary'] })
    const at = `/api/admin/f/${id}/responses/${rid}`
    expect((await call('GET', at, { session: secretary })).status).toBe(404)
    expect(
      (await call('POST', `${at}/move`, { session: secretary, body: { transition: 'chat' } }))
        .status,
    ).toBe(404)
    const row = await env.DB.prepare(`SELECT stage FROM forms_responses WHERE id = ?`)
      .bind(rid)
      .first<{ stage: string }>()
    expect(row?.stage).toBe('received')
    const audited = await env.DB.prepare(`SELECT count(*) AS n FROM audit_log WHERE target_id = ?`)
      .bind(rid)
      .first<{ n: number }>()
    expect(audited?.n).toBe(0)
  })

  it('refuses to export to a reader without the right to', async () => {
    const { id } = await answered(
      { definition: withDecision, settings: helloSettings },
      { message: 'A made-up message.' },
    )
    const reader = await signedIn(env.DB, { roles: ['central_team'] })
    expect(
      await call('GET', `/api/admin/f/${id}/responses/export`, { session: reader }),
    ).toMatchObject({ status: 403, body: { data: { error: 'forbidden' } } })
  })

  it.each(['DATA_KEY', 'BLIND_INDEX_KEY'])(
    'fails closed on the response screens without %s: unavailable, nothing shown or changed',
    async (setting) => {
      const { id, rid } = await answered()
      const secretary = await signedIn(env.DB, { roles: ['secretary'] })
      const env_ = { [setting]: undefined }
      const one = await call('GET', `/api/admin/f/${id}/responses/${rid}`, {
        session: secretary,
        env: env_,
      })
      expect(one.status).toBe(503)
      expect(JSON.stringify(one.body)).toContain('unavailable')
      expect(JSON.stringify(one.body)).not.toContain('sample.fox@example.org')
      const moved = await call('POST', `/api/admin/f/${id}/responses/${rid}/move`, {
        session: secretary,
        env: env_,
        body: { transition: 'chat' },
      })
      expect(moved.status).toBe(503)
      const row = await env.DB.prepare(`SELECT stage FROM forms_responses WHERE id = ?`)
        .bind(rid)
        .first<{ stage: string }>()
      expect(row?.stage).toBe('received')
      const looks = await env.DB.prepare(
        `SELECT count(*) AS n FROM audit_log WHERE target_id = ? AND action = 'view_form_response'`,
      )
        .bind(rid)
        .first<{ n: number }>()
      expect(looks?.n).toBe(0)
    },
  )

  it('does not reach a response through another form', async () => {
    const a = await answered()
    const b = await answered()
    const secretary = await signedIn(env.DB, { roles: ['secretary'] })
    const routes: [string, string, unknown][] = [
      ['GET', `/api/admin/f/${b.id}/responses/${a.rid}`, undefined],
      ['POST', `/api/admin/f/${b.id}/responses/${a.rid}/move`, { transition: 'chat' }],
      ['POST', `/api/admin/f/${b.id}/responses/${a.rid}/event`, { event: 'outcome_told' }],
      ['POST', `/api/admin/f/${b.id}/responses/${a.rid}/delete`, undefined],
      ['POST', `/api/admin/f/${b.id}/responses/${a.rid}/safeguarding`, undefined],
    ]
    for (const [method, path, body] of routes)
      expect(
        (
          await call(method, path, {
            session: secretary,
            body,
            env: { SAFEGUARDING_KEY: makeTestKey() },
          })
        ).status,
        `${method} ${path}`,
      ).toBe(404)
    expect(await responseIds(a.id)).toEqual([a.rid])
  })

  it('lets the chair read and a trustee chair record an outcome without the right to move (FE-03)', async () => {
    const { id, rid } = await answered()
    // The chair reads trustee applications (P4), so they hold the right to.
    const chair = await signedIn(env.DB, { roles: ['chair'], subject: 'usr_testchair' })
    expect((await call('GET', `/api/admin/f/${id}/responses`, { session: chair })).status).toBe(200)
    expect(
      await call('POST', `/api/admin/f/${id}/responses/${rid}/move`, {
        session: chair,
        body: { transition: 'chat' },
      }),
    ).toMatchObject({ status: 403, body: { data: { error: 'forbidden' } } })

    // A trustee in the chair may decide, but an ordinary move is still for those who move.
    const decider = await signedIn(env.DB, {
      roles: ['trustee', 'chair'],
      subject: 'usr_testdecider',
    })
    expect(
      await call('POST', `/api/admin/f/${id}/responses/${rid}/move`, {
        session: decider,
        body: { transition: 'chat' },
      }),
    ).toMatchObject({ status: 403, body: { ok: false, error: 'move_needed' } })
    const secretary = await signedIn(env.DB, { roles: ['secretary'], subject: 'usr_testsec' })
    expect(
      await call('POST', `/api/admin/f/${id}/responses/${rid}/move`, {
        session: secretary,
        body: { transition: 'chat' },
      }),
    ).toMatchObject({ status: 200 })

    // A trustee who is not one of the form's readers reaches nothing.
    const trustee = await signedIn(env.DB, { roles: ['trustee'], subject: 'usr_testtrustee' })
    expect(
      (
        await call('POST', `/api/admin/f/${id}/responses/${rid}/move`, {
          session: trustee,
          body: { transition: 'appoint', reason: 'Made-up reason.' },
        })
      ).status,
    ).toBe(404)

    expect(
      await call('POST', `/api/admin/f/${id}/responses/${rid}/move`, {
        session: decider,
        body: { transition: 'appoint', reason: 'Made-up reason.' },
      }),
    ).toMatchObject({ status: 200, body: { ok: true } })
    const moves = await env.DB.prepare(
      `SELECT actor, to_stage FROM forms_moves WHERE response_id = ? ORDER BY at, to_stage`,
    )
      .bind(rid)
      .all<{ actor: string; to_stage: string }>()
    expect(moves.results).toContainEqual({ actor: 'mail:usr_testdecider', to_stage: 'appointed' })
  })

  it('refuses a decision to someone who may only move, and a delete to someone who may not', async () => {
    const { id, rid } = await answered(
      { definition: withDecision, settings: helloSettings },
      { message: 'A made-up message.' },
    )
    const team = await signedIn(env.DB, { roles: ['central_team'] })
    expect(
      await call('POST', `/api/admin/f/${id}/responses/${rid}/move`, {
        session: team,
        body: { transition: 'accept', reason: 'Made-up reason.' },
      }),
    ).toMatchObject({ status: 403, body: { ok: false, error: 'decide_needed' } })
    expect(
      await call('POST', `/api/admin/f/${id}/responses/${rid}/delete`, { session: team }),
    ).toMatchObject({ status: 403, body: { data: { error: 'forbidden' } } })

    // Someone who may decide and delete, but is not one of this form's readers.
    const secretary = await signedIn(env.DB, { roles: ['secretary'], subject: 'usr_testsec' })
    for (const action of ['move', 'delete'])
      expect(
        (
          await call('POST', `/api/admin/f/${id}/responses/${rid}/${action}`, {
            session: secretary,
            body: { transition: 'accept', reason: 'Made-up reason.' },
          })
        ).status,
      ).toBe(404)
    expect(await responseIds(id)).toEqual([rid])
  })

  it('refuses an answer or an address longer than the columns hold, and keeps nothing', async () => {
    // No length rule on the question, so only the store's own cap stands between it and the row.
    const { id, slug } = await openForm(env.DB, {
      definition: withDecision,
      settings: helloSettings,
    })
    siteverify.action = slug
    const long = await call('POST', `/api/f/${slug}`, {
      body: envelope(1, { message: 'x'.repeat(70_000) }),
    })
    expect(long.status).toBe(422)
    expect(long.body.issues).toEqual({ message: [{ rule: 'maxLength' }] })
    expect(await responseIds(id)).toEqual([])

    const trustee = await openForm(env.DB)
    siteverify.action = trustee.slug
    const address = `${'a'.repeat(243)}@example.org`
    expect(address.length).toBe(255)
    const far = await call('POST', `/api/f/${trustee.slug}`, {
      body: envelope(1, { ...trusteeAnswers(), respondent: address }),
    })
    expect(far.status).toBe(422)
    expect(far.body.issues).toEqual({ respondent: [{ rule: 'maxLength' }] })
    expect(await responseIds(trustee.id)).toEqual([])
  })

  it('answers a database refusal with 503 and a code only', async () => {
    const { id, slug } = await openForm(env.DB)
    siteverify.action = slug
    // A made-up trigger refuses every answer row, as a CHECK constraint would.
    await env.DB.prepare(
      `CREATE TRIGGER e2e_made_up_refusal BEFORE INSERT ON forms_answers
       BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: made_up_check'); END`,
    ).run()
    try {
      const reply = await call('POST', `/api/f/${slug}`, { body: envelope() })
      expect(reply).toMatchObject({ status: 503, body: { ok: false, error: 'unavailable' } })
    } finally {
      await env.DB.prepare(`DROP TRIGGER e2e_made_up_refusal`).run()
    }
    expect(await responseIds(id)).toEqual([])
    expect(logs.some((line) => line.includes('response_store_refused'))).toBe(true)
    expect(logs.join('\n')).not.toContain('A made-up reason')
  })

  it('refuses an event to someone who may not move responses, and leaves the date alone', async () => {
    const { id, rid } = await answered(
      { definition: withDecision, settings: helloSettings },
      { message: 'A made-up message.' },
    )
    const dateOf = async () =>
      (await env.DB.prepare(`SELECT delete_after FROM forms_responses WHERE id = ?`)
        .bind(rid)
        .first<{ delete_after: number }>())!.delete_after
    const before = await dateOf()
    for (const role of ['treasurer', 'trustee'] as const) {
      const session = await signedIn(env.DB, { roles: [role], subject: `usr_test${role}` })
      expect(
        await call('POST', `/api/admin/f/${id}/responses/${rid}/event`, {
          session,
          body: { event: 'replied' },
        }),
        role,
      ).toMatchObject({ status: 403, body: { data: { error: 'forbidden' } } })
    }
    expect(await dateOf()).toBe(before)
  })

  it('tells the outcome once, and only after a decision', async () => {
    const { id, rid } = await answered()
    const secretary = await signedIn(env.DB, { roles: ['secretary'] })
    const at = `/api/admin/f/${id}/responses/${rid}/event`
    const told = { session: secretary, body: { event: 'outcome_told' } }
    expect(await call('POST', at, told)).toMatchObject({
      status: 409,
      body: { ok: false, error: 'not_decided' },
    })
    for (const [transition, reason] of [
      ['chat', undefined],
      ['appoint', 'Made-up reason.'],
    ])
      expect(
        (
          await call('POST', `/api/admin/f/${id}/responses/${rid}/move`, {
            session: secretary,
            body: { transition, reason },
          })
        ).status,
      ).toBe(200)
    expect(await call('POST', at, told)).toMatchObject({ status: 200, body: { ok: true } })
    expect(await call('POST', at, told)).toMatchObject({
      status: 409,
      body: { ok: false, error: 'already_told' },
    })
  })

  it('still lets a reader pass on or delete a response once its purpose has changed', async () => {
    const { id, rid } = await answered()
    const secretary = await signedIn(env.DB, { roles: ['secretary', 'chair'] })
    // As if a reviewed change to the purposes had taken the secretary off this purpose's readers.
    const purpose = findPurpose('trustee_application') as { readers: readonly string[] }
    const readers = purpose.readers
    purpose.readers = ['chair', 'safeguarding_lead']
    try {
      // Reading is closed until the form is published again...
      expect(
        (await call('GET', `/api/admin/f/${id}/responses/${rid}`, { session: secretary })).status,
      ).toBe(404)
      // ...but a reader the purpose still allows may pass it on or delete it.
      const onlySecretary = await signedIn(env.DB, {
        roles: ['secretary'],
        subject: 'usr_testonlysec',
      })
      expect(
        (
          await call('POST', `/api/admin/f/${id}/responses/${rid}/delete`, {
            session: onlySecretary,
          })
        ).status,
      ).toBe(404)
      expect(
        await call('POST', `/api/admin/f/${id}/responses/${rid}/safeguarding`, {
          session: secretary,
          env: { SAFEGUARDING_KEY: makeTestKey() },
        }),
      ).toMatchObject({ status: 200, body: { ok: true } })
    } finally {
      purpose.readers = readers
    }
    expect(await responseIds(id)).toEqual([])
  })

  it('records a reply on a say hello message, and only the event its purpose counts from', async () => {
    const { id, rid } = await answered(
      { definition: withDecision, settings: helloSettings },
      { message: 'A made-up message.' },
    )
    const team = await signedIn(env.DB, { roles: ['central_team'] })
    const at = `/api/admin/f/${id}/responses/${rid}/event`
    expect(await call('POST', at, { session: team, body: { event: 'replied' } })).toMatchObject({
      status: 200,
      body: { ok: true },
    })
    expect(
      await call('POST', at, { session: team, body: { event: 'outcome_told' } }),
    ).toMatchObject({ status: 422, body: { ok: false, error: 'not_counted' } })
    expect((await call('POST', at, { body: { event: 'replied' } })).status).toBe(401)
  })

  describe('passing a response to safeguarding', () => {
    const at = (id: string, rid: string) => `/api/admin/f/${id}/responses/${rid}/safeguarding`

    it('needs a signed-in reader of the form', async () => {
      const { id, rid } = await answered()
      expect((await call('POST', at(id, rid))).status).toBe(401)
      const team = await signedIn(env.DB, { roles: ['central_team'] })
      expect((await call('POST', at(id, rid), { session: team })).status).toBe(404)
      expect(await responseIds(id)).toEqual([rid])
    })

    it('refuses a form with nothing written in people’s own words', async () => {
      const choicesOnly: Definition = {
        format: 1,
        pages: [
          {
            id: 'p1',
            title: 'About you',
            items: [
              {
                kind: 'question',
                id: 'over_18',
                key: 'over_18',
                type: 'yesno',
                label: 'Are you 18 or over?',
                required: true,
                dataClass: 'internal',
              },
            ],
          },
        ],
      }
      const { id, rid } = await answered({ definition: choicesOnly }, { over_18: true })
      const secretary = await signedIn(env.DB, { roles: ['secretary'] })
      expect(
        await call('POST', at(id, rid), {
          session: secretary,
          env: { SAFEGUARDING_KEY: makeTestKey() },
        }),
      ).toMatchObject({ status: 409, body: { data: { error: 'no_free_text' } } })
      expect(await responseIds(id)).toEqual([rid])
    })

    it('keeps the response when there is no key to encrypt with', async () => {
      const { id, rid } = await answered()
      const secretary = await signedIn(env.DB, { roles: ['secretary'] })
      expect((await call('POST', at(id, rid), { session: secretary })).status).toBe(503)
      expect(await responseIds(id)).toEqual([rid])
    })

    it('moves it into the encrypted store once, and deletes it here', async () => {
      const { id, rid } = await answered()
      const secretary = await signedIn(env.DB, { roles: ['secretary'] })
      const key = { SAFEGUARDING_KEY: makeTestKey() }
      const first = await call('POST', at(id, rid), { session: secretary, env: key })
      expect(first.status).toBe(200)
      // Nothing from the response comes back (#36).
      expect(first.body).toEqual({ ok: true })
      expect(await responseIds(id)).toEqual([])
      expect((await call('POST', at(id, rid), { session: secretary, env: key })).status).toBe(404)
    })

    it('writes no view entry for its own read, which would link the item to the response (#264)', async () => {
      const { id, rid } = await answered()
      const secretary = await signedIn(env.DB, { roles: ['secretary'] })
      const key = { SAFEGUARDING_KEY: makeTestKey() }
      expect((await call('POST', at(id, rid), { session: secretary, env: key })).status).toBe(200)
      const { results } = await env.DB.prepare(
        `SELECT action FROM audit_log WHERE action = 'view_form_response' AND target_id = ?`,
      )
        .bind(rid)
        .all()
      expect(results).toEqual([])
    })
  })
})

describe('reviewing responses with a vote or marks (#173)', () => {
  const message = {
    kind: 'question',
    id: 'message',
    key: 'message',
    type: 'text.long',
    label: 'Your message',
    required: true,
    dataClass: 'free-text',
  } as const
  const settings = {
    purpose: 'say_hello',
    readers: ['central_team', 'secretary'],
    audience: 'anyone',
  } as const
  /** Received, then a vote by the central team, then a decision. */
  const voted = (
    review: Partial<NonNullable<Definition['workflow']>['stages'][number]['review']> = {},
  ): Definition => ({
    format: 1,
    pages: [{ id: 'p1', title: 'Your message', items: [message] }],
    workflow: {
      stages: [
        { key: 'received', name: 'Received', kind: 'pending' },
        {
          key: 'vote',
          name: 'Team vote',
          kind: 'in_review',
          review: {
            mode: 'vote',
            reviewers: { role: 'central_team' },
            pass: 'majority',
            quorum: 2,
            ...review,
          },
        },
        { key: 'accepted', name: 'Accepted', kind: 'approved' },
      ],
      transitions: [
        { key: 'start', from: 'received', to: 'vote', label: 'Start the vote', who: 'staff' },
        {
          key: 'accept',
          from: 'vote',
          to: 'accepted',
          label: 'Accept',
          who: 'staff',
          needsReason: true,
        },
      ],
    },
  })
  /** Marked from the moment it arrives, with the marks shown to reviewers straight away. */
  const marked: Definition = {
    format: 1,
    pages: [{ id: 'p1', title: 'Your message', items: [message] }],
    workflow: {
      stages: [
        {
          key: 'marking',
          name: 'Marking',
          kind: 'in_review',
          review: {
            mode: 'scores',
            reviewers: { role: 'central_team' },
            criteria: [
              { id: 'clear', label: 'Clear', max: 5 },
              { id: 'kind', label: 'Kind', max: 3, weight: 2 },
            ],
            open: true,
          },
        },
        { key: 'accepted', name: 'Accepted', kind: 'approved' },
      ],
      transitions: [
        {
          key: 'accept',
          from: 'marking',
          to: 'accepted',
          label: 'Accept',
          who: 'staff',
          needsReason: true,
        },
      ],
    },
  }

  async function received(definition: Definition) {
    const { id, slug } = await openForm(env.DB, { definition, settings })
    siteverify.action = slug
    const sent = await call('POST', `/api/f/${slug}`, {
      body: envelope(1, { message: 'A made-up message.' }),
    })
    expect(sent.status).toBe(201)
    const [rid] = await responseIds(id)
    return { id, rid: rid!, at: `/api/admin/f/${id}/responses/${rid}` }
  }
  const rounds = (rid: string) =>
    env.DB.prepare(
      `SELECT stage, closed_at IS NULL AS open, released_at IS NOT NULL AS released
       FROM forms_review_rounds WHERE response_id = ? ORDER BY opened_at, id`,
    )
      .bind(rid)
      .all<{ stage: string; open: number; released: number }>()
      .then((r) => r.results)
  const audits = (action: string, rid: string) =>
    env.DB.prepare(`SELECT actor FROM audit_log WHERE action = ? AND target_id = ?`)
      .bind(action, rid)
      .all()
      .then((r) => r.results.length)
  const reviewer = (subject: string) =>
    signedIn(env.DB, { roles: ['central_team'], subject: `usr_test${subject}` })

  it('opens a round as a response arrives in a review stage and closes it as it moves on', async () => {
    const { rid, at } = await received(marked)
    expect(await rounds(rid)).toEqual([{ stage: 'marking', open: 1, released: 0 }])

    const a = await reviewer('marka')
    const got = await call('GET', at, { session: a })
    expect(got.body.review).toMatchObject({
      stageKey: 'marking',
      mode: 'scores',
      open: true,
      submitted: 0,
      reviewer: true,
      decider: false,
      mine: null,
    })

    const secretary = await signedIn(env.DB, { roles: ['secretary'] })
    expect(
      (
        await call('POST', `${at}/move`, {
          session: secretary,
          body: { transition: 'accept', reason: 'A made-up reason.' },
        })
      ).status,
    ).toBe(200)
    expect(await rounds(rid)).toEqual([{ stage: 'marking', open: 0, released: 0 }])
    expect((await call('GET', at, { session: a })).body.review).toMatchObject({ open: false })
    expect(
      await call('PUT', `${at}/review`, { session: a, body: { scores: { clear: 3, kind: 2 } } }),
    ).toMatchObject({ status: 409, body: { error: 'closed' } })
  })

  it('takes whole-number marks within range for every criterion, and shows them in the open', async () => {
    const { rid, at } = await received(marked)
    const a = await reviewer('marka')
    const b = await reviewer('markb')
    for (const scores of [
      { clear: 3 },
      { clear: 6, kind: 1 },
      { clear: 2.5, kind: 1 },
      { clear: 1, kind: 1, other: 1 },
      'x',
    ])
      expect(await call('PUT', `${at}/review`, { session: a, body: { scores } })).toMatchObject({
        status: 422,
        body: { error: 'bad_scores' },
      })
    expect(
      await call('PUT', `${at}/review`, {
        session: a,
        body: { scores: { clear: 4, kind: 3 }, comment: 'x'.repeat(2001) },
      }),
    ).toMatchObject({ status: 422, body: { error: 'too_long' } })
    expect(
      (await call('PUT', `${at}/review`, { session: a, body: { scores: { clear: 4, kind: 3 } } }))
        .status,
    ).toBe(200)
    expect(
      (
        await call('PUT', `${at}/review`, {
          session: b,
          body: { scores: { clear: 2, kind: 1 }, comment: 'A made-up note.' },
        })
      ).status,
    ).toBe(200)
    // Changing a review replaces it.
    expect(
      (await call('PUT', `${at}/review`, { session: b, body: { scores: { clear: 2, kind: 2 } } }))
        .status,
    ).toBe(200)
    const view = (await call('GET', at, { session: a })).body.review as {
      summary: {
        criteria: { mean: number; low: number; high: number }[]
        total: number
        outOf: number
      }
      reviews: { scores: Record<string, number>; comment: string }[]
      submitted: number
    }
    expect(view.submitted).toBe(2)
    expect(view.summary.criteria).toMatchObject([
      { mean: 3, low: 2, high: 4 },
      { mean: 2.5, low: 2, high: 3 },
    ])
    expect(view.summary).toMatchObject({ total: 3 + 2.5 * 2, outOf: 5 + 3 * 2 })
    expect(view.reviews).toHaveLength(2)
    expect(view.reviews.map((r) => r.comment)).toEqual(['', ''])
    expect(await audits('review_form_response', rid)).toBe(3)
  })

  it('shows a reader who neither reviews nor decides only how many are in, even in the open', async () => {
    // The secretaries mark this one, in the open; the central team read it but neither mark nor
    // decide (Kit, #196).
    const bySecretaries: Definition = {
      ...marked,
      workflow: {
        ...marked.workflow!,
        stages: marked.workflow!.stages.map((stage) =>
          stage.review
            ? { ...stage, review: { ...stage.review, reviewers: { role: 'secretary' } } }
            : stage,
        ),
      },
    }
    const { at } = await received(bySecretaries)
    const secretary = await signedIn(env.DB, { roles: ['secretary'] })
    expect(
      (
        await call('PUT', `${at}/review`, {
          session: secretary,
          body: { scores: { clear: 4, kind: 3 }, comment: 'A made-up note.' },
        })
      ).status,
    ).toBe(200)
    const reader = await reviewer('plainreader')
    const view = (await call('GET', at, { session: reader })).body.review
    expect(view).toMatchObject({
      inTheOpen: true,
      submitted: 1,
      reviewer: false,
      decider: false,
      mine: null,
      tally: null,
      summary: null,
      reviews: null,
    })
    expect(JSON.stringify(view)).not.toContain('made-up note')
    // The secretary, who marks it, sees the marks and who gave them.
    expect((await call('GET', at, { session: secretary })).body.review).toMatchObject({
      reviewer: true,
      summary: { total: 4 + 3 * 2 },
      reviews: [{ name: 'Test Organiser', comment: 'A made-up note.' }],
    })
  })

  it('keeps each vote to its reviewer until somebody who may decide releases the result', async () => {
    const { rid, at } = await received(voted())
    const a = await reviewer('votea')
    const b = await reviewer('voteb')
    const secretary = await signedIn(env.DB, { roles: ['secretary'] })
    // Nothing to review until the response reaches the vote.
    expect(await call('PUT', `${at}/review`, { session: a, body: { vote: 'for' } })).toMatchObject({
      status: 404,
    })
    expect(
      (await call('POST', `${at}/move`, { session: a, body: { transition: 'start' } })).status,
    ).toBe(200)
    expect(await rounds(rid)).toEqual([{ stage: 'vote', open: 1, released: 0 }])

    expect(
      await call('PUT', `${at}/review`, { session: a, body: { vote: 'maybe' } }),
    ).toMatchObject({
      status: 422,
      body: { error: 'no_vote' },
    })
    // The secretary reads the form but isn't a reviewer here.
    expect(
      await call('PUT', `${at}/review`, { session: secretary, body: { vote: 'for' } }),
    ).toMatchObject({ status: 403, body: { error: 'not_reviewer' } })
    expect(
      (
        await call('PUT', `${at}/review`, {
          session: a,
          body: { vote: 'for', comment: 'A made-up note.' },
        })
      ).status,
    ).toBe(200)

    const before = (await call('GET', at, { session: a })).body.review
    expect(before).toMatchObject({
      submitted: 1,
      quorum: 2,
      quorate: false,
      mine: { status: 'submitted', vote: 'for', comment: 'A made-up note.' },
      tally: null,
      reviews: null,
    })
    expect((await call('GET', at, { session: b })).body.review).toMatchObject({
      submitted: 1,
      mine: null,
      tally: null,
    })
    expect((await call('GET', at, { session: secretary })).body.review).toMatchObject({
      decider: true,
      tally: null,
      reviews: null,
    })
    expect(
      (await call('PUT', `${at}/review`, { session: b, body: { vote: 'against' } })).status,
    ).toBe(200)

    // Only somebody who may decide releases it.
    expect(await call('POST', `${at}/review/release`, { session: a })).toMatchObject({
      status: 403,
      body: { data: { error: 'forbidden' } },
    })
    expect(await call('POST', `${at}/review/release`, { session: secretary })).toMatchObject({
      status: 200,
      body: { ok: true },
    })
    expect(await audits('release_form_reviews', rid)).toBe(1)
    expect(await call('POST', `${at}/review/release`, { session: secretary })).toMatchObject({
      status: 409,
      body: { error: 'closed' },
    })

    // Reviewers see the count, not who voted which way; the secretary sees both.
    expect((await call('GET', at, { session: a })).body.review).toMatchObject({
      released: true,
      quorate: true,
      tally: { for: 1, against: 1, abstain: 0, passed: false },
      reviews: null,
    })
    const named = (await call('GET', at, { session: secretary })).body.review as {
      reviews: { name: string; vote: string }[]
    }
    expect(named.reviews.map((r) => r.vote).sort()).toEqual(['against', 'for'])
    expect(named.reviews[0]!.name).toBe('Test Organiser')
    // No review changes after release.
    expect(
      await call('PUT', `${at}/review`, { session: a, body: { vote: 'against' } }),
    ).toMatchObject({
      status: 409,
      body: { error: 'released' },
    })
  })

  const castBy = (rid: string) =>
    env.DB.prepare(
      `SELECT reviewer, reviewer_name, status, vote, comment FROM forms_reviews
       WHERE response_id = ? ORDER BY vote`,
    )
      .bind(rid)
      .all<{ reviewer: string; reviewer_name: string; status: string; vote: string | null }>()
      .then((r) => r.results)

  it('never names who voted which way in a secret vote, and forgets it once released', async () => {
    const { rid, at } = await received(voted({ secret: true, quorum: 1 }))
    const a = await reviewer('secreta')
    const secretary = await signedIn(env.DB, { roles: ['secretary'] })
    await call('POST', `${at}/move`, { session: a, body: { transition: 'start' } })
    // A secret vote takes no comment (Ezra, #196).
    expect(
      (
        await call('PUT', `${at}/review`, {
          session: a,
          body: { vote: 'for', comment: 'A made-up note.' },
        })
      ).status,
    ).toBe(200)
    expect(await castBy(rid)).toEqual([
      {
        reviewer: 'mail:usr_testsecreta',
        // Stored sealed (ADR-0015), never in clear.
        reviewer_name: expect.stringMatching(/^e1\.v1\./),
        status: 'submitted',
        vote: 'for',
        comment: null,
      },
    ])
    const before = await env.DB.prepare(`SELECT max(rowid) AS n FROM forms_reviews`).first<{
      n: number
    }>()
    expect((await call('POST', `${at}/review/release`, { session: secretary })).status).toBe(200)
    // Written again, so a row's place no longer follows the order people handed in (Nadia, #196).
    const placed = await env.DB.prepare(
      `SELECT min(rowid) AS n FROM forms_reviews WHERE response_id = ? AND status = 'submitted'`,
    )
      .bind(rid)
      .first<{ n: number }>()
    expect(placed!.n).toBeGreaterThan(before!.n)
    expect((await call('GET', at, { session: secretary })).body.review).toMatchObject({
      secret: true,
      tally: { for: 1, passed: true },
      reviews: null,
    })
    // Released, the vote still counts but no longer says whose it was (Nadia, #196): a random
    // token for the reviewer, and the release time for when it was cast.
    const [cast] = await castBy(rid)
    expect(cast).toMatchObject({ reviewer_name: 'p0.-', status: 'submitted', vote: 'for' })
    expect(cast!.reviewer).toMatch(/^secret:[0-9a-f]{32}$/)
    const linked = await env.DB.prepare(
      `SELECT count(*) AS n FROM forms_reviews w
       JOIN forms_review_rounds n ON n.id = w.round_id
       WHERE w.response_id = ? AND w.status = 'submitted'
         AND (w.at <> n.released_at OR w.reviewer IN (SELECT actor FROM audit_log)
              OR w.id IN (SELECT target_id FROM audit_log))`,
    )
      .bind(rid)
      .first<{ n: number }>()
    expect(linked?.n).toBe(0)
    expect((await call('GET', at, { session: a })).body.review).toMatchObject({
      submitted: 1,
      mine: null,
      tally: { for: 1 },
    })
  })

  it('forgets who cast a secret vote once the response moves on, released or not', async () => {
    const { rid, at } = await received(voted({ secret: true, quorum: 1 }))
    const a = await reviewer('secretmovea')
    const b = await reviewer('secretmoveb')
    const secretary = await signedIn(env.DB, { roles: ['secretary'] })
    await call('POST', `${at}/move`, { session: a, body: { transition: 'start' } })
    await call('PUT', `${at}/review`, { session: a, body: { vote: 'for' } })
    // A declared conflict keeps its reviewer, so they are still refused the response.
    await call('POST', `${at}/review/conflict`, { session: b })
    expect(
      (
        await call('POST', `${at}/move`, {
          session: secretary,
          body: { transition: 'accept', reason: 'A made-up reason.' },
        })
      ).status,
    ).toBe(200)
    const rows = await castBy(rid)
    expect(rows.find((r) => r.status === 'submitted')!.reviewer).toMatch(/^secret:/)
    expect(rows.find((r) => r.status === 'conflicted')!.reviewer).toBe('mail:usr_testsecretmoveb')
    expect((await call('GET', at, { session: b })).status).toBe(403)
  })

  it('keeps the marks when unlinking a round of marks', async () => {
    // Publishing now refuses secret marks (`review-secret-marks`), but a rewrite must still keep
    // the marks rather than break the table's checks (Theo, #196).
    const { rid, at } = await received(marked)
    const a = await reviewer('secretmarks')
    const secretary = await signedIn(env.DB, { roles: ['secretary'] })
    expect(
      (await call('PUT', `${at}/review`, { session: a, body: { scores: { clear: 4, kind: 2 } } }))
        .status,
    ).toBe(200)
    expect((await call('POST', `${at}/review/release`, { session: secretary })).status).toBe(200)
    await env.DB.batch(
      unlinkSecretStatements(env.DB, rid, 'marking', Math.floor(Date.now() / 1000)),
    )
    const row = await env.DB.prepare(
      `SELECT reviewer, reviewer_name, scores FROM forms_reviews WHERE response_id = ?`,
    )
      .bind(rid)
      .first<{ reviewer: string; reviewer_name: string; scores: string }>()
    expect(row!.reviewer).toMatch(/^secret:/)
    expect(row!.reviewer_name).toBe('p0.-')
    expect(JSON.parse(row!.scores)).toEqual({ clear: 4, kind: 2 })
  })

  it('keeps who voted which way in a vote that is not secret, after release and moving on', async () => {
    const { rid, at } = await received(voted({ quorum: 1 }))
    const a = await reviewer('opena')
    const secretary = await signedIn(env.DB, { roles: ['secretary'] })
    await call('POST', `${at}/move`, { session: a, body: { transition: 'start' } })
    await call('PUT', `${at}/review`, { session: a, body: { vote: 'for' } })
    await call('POST', `${at}/review/release`, { session: secretary })
    await call('POST', `${at}/move`, {
      session: secretary,
      body: { transition: 'accept', reason: 'A made-up reason.' },
    })
    expect((await castBy(rid))[0]!.reviewer).toBe('mail:usr_testopena')
  })

  describe('passing a reviewer comment to safeguarding', () => {
    const passes = () =>
      env.DB.prepare(
        `SELECT count(*) AS n FROM audit_log WHERE action = 'pass_to_safeguarding' AND actor = ?`,
      )
        .bind('mail:usr_testcommenta')
        .first<{ n: number }>()
        .then((r) => r!.n)
    const reviewIdOf = async (rid: string, subject: string) =>
      (await env.DB.prepare(`SELECT id FROM forms_reviews WHERE response_id = ? AND reviewer = ?`)
        .bind(rid, `mail:usr_test${subject}`)
        .first<{ id: string }>())!.id

    it('moves a comment its reader can see into the store, blanking it and keeping the vote', async () => {
      const { rid, at } = await received(voted({ quorum: 1 }))
      const a = await reviewer('commenta')
      const b = await reviewer('commentb')
      await call('POST', `${at}/move`, { session: a, body: { transition: 'start' } })
      await call('PUT', `${at}/review`, {
        session: a,
        body: { vote: 'for', comment: 'A made-up worry.' },
      })
      const review = await reviewIdOf(rid, 'commenta')
      const path = `${at}/review/${review}/safeguarding`
      const key = { SAFEGUARDING_KEY: makeTestKey() }
      const mine = (await call('GET', at, { session: a })).body.review
      expect(mine).toMatchObject({ handOver: true, mine: { id: review } })

      // Another reviewer can't see it before release, so can't pass it either.
      expect(await call('POST', path, { session: b, env: key })).toMatchObject({
        status: 404,
        body: { data: { error: 'not_found' } },
      })
      // Not signed in, or without the hand-over permission (every role that reads responses holds
      // it in P4, so a trustee stands in), or no key to encrypt with.
      expect((await call('POST', path, { env: key })).status).toBe(401)
      const trustee = await signedIn(env.DB, { roles: ['trustee'], subject: 'usr_testtrustee' })
      expect((await call('POST', path, { session: trustee, env: key })).status).toBe(403)
      expect((await call('POST', path, { session: a })).status).toBe(503)

      const passed = await call('POST', path, { session: a, env: key })
      expect(passed).toMatchObject({ status: 200, body: { ok: true } })
      const row = await env.DB.prepare(`SELECT vote, comment FROM forms_reviews WHERE id = ?`)
        .bind(review)
        .first()
      expect(row).toEqual({ vote: 'for', comment: null })
      expect(await passes()).toBe(1)
      expect((await call('POST', path, { session: a, env: key })).status).toBe(404)

      // A new comment on the same review can be passed on too (Ezra, #196).
      expect(
        (
          await call('PUT', `${at}/review`, {
            session: a,
            body: { vote: 'for', comment: 'Another made-up worry.' },
          })
        ).status,
      ).toBe(200)
      expect(await reviewIdOf(rid, 'commenta')).toBe(review)
      expect((await call('POST', path, { session: a, env: key })).status).toBe(200)
      expect(
        await env.DB.prepare(`SELECT comment FROM forms_reviews WHERE id = ?`).bind(review).first(),
      ).toEqual({ comment: null })
      expect(await passes()).toBe(2)
    })

    it('lets somebody who may decide pass a named comment, on a form with no free text', async () => {
      // A trustee application asking only yes or no, voted on by the secretaries.
      const base = voted({ quorum: 1, reviewers: { role: 'secretary' } })
      const choicesOnly: Definition = {
        ...base,
        pages: [
          {
            id: 'p1',
            title: 'About you',
            items: [
              {
                kind: 'question',
                id: 'over_18',
                key: 'over_18',
                type: 'yesno',
                label: 'Are you 18 or over?',
                required: true,
                dataClass: 'internal',
              },
            ],
          },
        ],
      }
      const { id, slug } = await openForm(env.DB, { definition: choicesOnly })
      siteverify.action = slug
      expect(
        (await call('POST', `/api/f/${slug}`, { body: envelope(1, { over_18: true }) })).status,
      ).toBe(201)
      const [rid] = await responseIds(id)
      const at = `/api/admin/f/${id}/responses/${rid}`
      const a = await signedIn(env.DB, { roles: ['secretary'], subject: 'usr_testnamedcomment' })
      const secretary = await signedIn(env.DB, { roles: ['secretary'] })
      await call('POST', `${at}/move`, { session: a, body: { transition: 'start' } })
      await call('PUT', `${at}/review`, {
        session: a,
        body: { vote: 'against', comment: 'A made-up worry.' },
      })
      await call('POST', `${at}/review/release`, { session: secretary })
      const review = await reviewIdOf(rid!, 'namedcomment')
      expect((await call('GET', at, { session: secretary })).body.review).toMatchObject({
        reviews: [{ id: review, comment: 'A made-up worry.' }],
      })
      expect(
        (
          await call('POST', `${at}/review/${review}/safeguarding`, {
            session: secretary,
            env: { SAFEGUARDING_KEY: makeTestKey() },
          })
        ).status,
      ).toBe(200)
      expect((await call('GET', at, { session: secretary })).body.review).toMatchObject({
        reviews: [{ id: review, comment: '' }],
      })
    })
  })

  it('shuts out a reviewer who declares a conflict of interest', async () => {
    const { id, rid, at } = await received(voted())
    const a = await reviewer('conflicta')
    const b = await reviewer('conflictb')
    await call('POST', `${at}/move`, { session: a, body: { transition: 'start' } })
    expect(
      (
        await call('PUT', `${at}/review`, {
          session: b,
          body: { vote: 'for', comment: 'A made-up note.' },
        })
      ).status,
    ).toBe(200)

    expect((await call('GET', '/api/admin/f/reviews', { session: b })).body.reviews).toMatchObject([
      { formId: id, responseId: rid, done: true, mode: 'vote', stage: 'Team vote' },
    ])
    expect(await call('POST', `${at}/review/conflict`, { session: b })).toMatchObject({
      status: 200,
      body: { ok: true },
    })
    expect(await audits('declare_review_conflict', rid)).toBe(1)
    // What they wrote is gone, and the response is closed to them.
    const row = await env.DB.prepare(
      `SELECT status, vote, comment FROM forms_reviews WHERE response_id = ? AND reviewer = ?`,
    )
      .bind(rid, 'mail:usr_testconflictb')
      .first()
    expect(row).toEqual({ status: 'conflicted', vote: null, comment: null })
    for (const [method, path, body] of [
      ['GET', at, undefined],
      ['PUT', `${at}/review`, { vote: 'for' }],
      ['POST', `${at}/review/conflict`, undefined],
      ['POST', `${at}/move`, { transition: 'accept', reason: 'A made-up reason.' }],
      ['POST', `${at}/event`, { event: 'replied' }],
    ] as const)
      expect(await call(method, path, { session: b, body })).toMatchObject({
        status: 403,
        body: { data: { error: 'conflicted' } },
      })
    expect((await call('GET', '/api/admin/f/reviews', { session: b })).body.reviews).toEqual([])
    // Others see that a conflict was declared, not by whom.
    expect((await call('GET', at, { session: a })).body.review).toMatchObject({
      submitted: 0,
      conflicted: 1,
    })
  })

  it('lists the reviews waiting for a person from their roles, naming no answer', async () => {
    const { id, rid } = await received(marked)
    const a = await reviewer('queuea')
    const queue = await call('GET', '/api/admin/f/reviews', { session: a })
    expect(queue.headers.get('Cache-Control')).toBe('no-store')
    expect(queue.body.reviews).toMatchObject([
      { formId: id, responseId: rid, done: false, mode: 'scores', stage: 'Marking' },
    ])
    expect(JSON.stringify(queue.body)).not.toContain('made-up message')
    // Not a reviewer here, and not signed in.
    const secretary = await signedIn(env.DB, { roles: ['secretary'] })
    expect(
      (await call('GET', '/api/admin/f/reviews', { session: secretary })).body.reviews,
    ).toEqual([])
    const developer = await signedIn(env.DB, { roles: ['developer'], subject: 'usr_testdev' })
    expect((await call('GET', '/api/admin/f/reviews', { session: developer })).status).toBe(403)
  })

  it("finds a person's reviews behind more than a queue's worth of others", async () => {
    // Older open rounds on a form this reviewer can't read must not fill the limit (Theo, #196).
    const other = await openForm(env.DB)
    const version = (await env.DB.prepare(`SELECT id FROM forms_versions WHERE form_id = ?`)
      .bind(other.id)
      .first<{ id: string }>())!.id
    const rows = Array.from({ length: QUEUE_MAX + 1 }, () => crypto.randomUUID())
    await env.DB.batch(
      rows.flatMap((id, n) => [
        env.DB.prepare(
          `INSERT INTO forms_responses (id, submission_id, form_id, version_id, locale, stage, received_at, delete_after)
           VALUES (?, ?, ?, ?, 'en-GB', 'chatting', ?, ?)`,
        ).bind(id, id, other.id, version, n + 1, 4_000_000_000),
        env.DB.prepare(
          `INSERT INTO forms_review_rounds (id, response_id, stage, opened_at) VALUES (?, ?, 'chatting', ?)`,
        ).bind(crypto.randomUUID(), id, n + 1),
      ]),
    )
    const { rid } = await received(marked)
    const a = await reviewer('crowda')
    expect((await call('GET', '/api/admin/f/reviews', { session: a })).body.reviews).toMatchObject([
      { responseId: rid },
    ])
  })

  it('drops a response from the queue once it is past its deletion date (Ezra, #347)', async () => {
    const { rid } = await received(marked)
    const a = await reviewer('expireda')
    expect((await call('GET', '/api/admin/f/reviews', { session: a })).body.reviews).toMatchObject([
      { responseId: rid },
    ])
    await env.DB.prepare(
      `UPDATE forms_responses SET received_at = unixepoch() - 100, delete_after = unixepoch() - 1 WHERE id = ?`,
    )
      .bind(rid)
      .run()
    expect((await call('GET', '/api/admin/f/reviews', { session: a })).body.reviews).toEqual([])
  })

  it('drops a round from the queue once released, unless the person reviewed it', async () => {
    const { rid, at } = await received(voted({ quorum: 1 }))
    const a = await reviewer('releaseda')
    const b = await reviewer('releasedb')
    const secretary = await signedIn(env.DB, { roles: ['secretary'] })
    await call('POST', `${at}/move`, { session: a, body: { transition: 'start' } })
    await call('PUT', `${at}/review`, { session: a, body: { vote: 'for' } })
    expect((await call('POST', `${at}/review/release`, { session: secretary })).status).toBe(200)
    expect((await call('GET', '/api/admin/f/reviews', { session: a })).body.reviews).toMatchObject([
      { responseId: rid, done: true, released: true },
    ])
    expect((await call('GET', '/api/admin/f/reviews', { session: b })).body.reviews).toEqual([])
  })

  it('deletes reviews with their response, and leaves a conflicted response out of an export', async () => {
    const { id, rid, at } = await received(voted({ quorum: 1 }))
    const a = await reviewer('deletea')
    await call('POST', `${at}/move`, { session: a, body: { transition: 'start' } })
    await call('PUT', `${at}/review`, {
      session: a,
      body: { vote: 'for', comment: 'A made-up note.' },
    })
    // A secretary with a conflict recorded on it doesn't get it in a file.
    await env.DB.prepare(
      `INSERT INTO forms_reviews (id, round_id, response_id, reviewer, reviewer_name, status, at)
       SELECT ?, id, response_id, ?, 'p0.Test Organiser', 'conflicted', unixepoch() FROM forms_review_rounds WHERE response_id = ?`,
    )
      .bind(crypto.randomUUID(), `mail:usr_testorganiser`, rid)
      .run()
    const secretary = await signedIn(env.DB, { roles: ['secretary'] })
    expect(
      (await call('GET', `/api/admin/f/${id}/responses/export`, { session: secretary })).body,
    ).toMatchObject({
      responses: [],
    })
    // Nor may they delete it (Nadia, #196); a secretary without a conflict may.
    expect(await call('POST', `${at}/delete`, { session: secretary })).toMatchObject({
      status: 403,
      body: { data: { error: 'conflicted' } },
    })
    const other = await signedIn(env.DB, { roles: ['secretary'], subject: 'usr_testsecretary' })
    expect((await call('POST', `${at}/delete`, { session: other })).status).toBe(200)
    const left = await env.DB.prepare(
      `SELECT (SELECT count(*) FROM forms_reviews WHERE response_id = ?1) AS reviews,
              (SELECT count(*) FROM forms_review_rounds WHERE response_id = ?1) AS rounds`,
    )
      .bind(rid)
      .first()
    expect(left).toEqual({ reviews: 0, rounds: 0 })
  })

  describe('one person signed in two ways (#340)', () => {
    // The run's made-up standard-tier keys (ADR-0015), so platform sessions load.
    const keys = SEALING_ENV
    const as = (session: string) => ({ session, env: keys })
    /** A Kinmeet mail session and a platform session for the same made-up person. */
    async function twoWays(name: string, roles: P4Role[] = ['central_team']) {
      const store = await identityStoreFromEnv({ DB: env.DB, ...keys })
      if (!store) throw new Error('test keys refused')
      const now = Math.floor(Date.now() / 1000)
      const personId = await invitePerson(
        store,
        {
          kind: 'managed',
          callName: 'Test Organiser',
          mailbox: `sample.${name}`,
          domain: 'example.org',
          oidcSub: `usr_test${name}`,
        },
        'test',
      )
      for (const role of roles) await grantRoleToPerson(store, personId, { role }, 'test', now - 60)
      const { token } = await startPersonSession(env.DB, { personId, kind: 'managed', now })
      return {
        mail: await signedIn(env.DB, { roles, subject: `usr_test${name}` }),
        person: token,
        ids: [`mail:usr_test${name}`, `person:${personId}`],
      }
    }
    const reviewRows = (rid: string) =>
      env.DB.prepare(
        `SELECT reviewer, status, vote FROM forms_reviews WHERE response_id = ? ORDER BY at, reviewer`,
      )
        .bind(rid)
        .all()
        .then((r) => r.results)

    for (const [first, then] of [
      ['mail', 'person'],
      ['person', 'mail'],
    ] as const)
      it(`keeps a conflict declared by ${first} sign-in when they come back by ${then}`, async () => {
        const { id, rid, at } = await received(voted())
        const a = await reviewer(`twoopen${first}`)
        await call('POST', `${at}/move`, { session: a, body: { transition: 'start' } })
        const both = await twoWays(`two${first}`)
        expect(await call('POST', `${at}/review/conflict`, as(both[first]))).toMatchObject({
          status: 200,
        })
        for (const [method, path, body] of [
          ['GET', at, undefined],
          ['PUT', `${at}/review`, { vote: 'for' }],
          ['POST', `${at}/review/conflict`, undefined],
          ['POST', `${at}/move`, { transition: 'accept', reason: 'A made-up reason.' }],
          ['POST', `${at}/event`, { event: 'replied' }],
        ] as const)
          expect(await call(method, path, { ...as(both[then]), body })).toMatchObject({
            status: 403,
            body: { data: { error: 'conflicted' } },
          })
        expect((await call('GET', '/api/admin/f/reviews', as(both[then]))).body.reviews).toEqual([])
        // Still one conflict, under the id it was declared as, and no second review.
        expect(await reviewRows(rid)).toEqual([
          {
            reviewer: both.ids[first === 'mail' ? 0 : 1],
            status: 'conflicted',
            vote: null,
          },
        ])
        expect(
          (await call('GET', `/api/admin/f/${id}/responses/${rid}`, { session: a })).body.review,
        ).toMatchObject({ submitted: 0, conflicted: 1 })
      })

    it('keeps one review per person, whichever way they signed in', async () => {
      const { id, rid, at } = await received(voted({ quorum: 2 }))
      const a = await reviewer('twovotea')
      await call('POST', `${at}/move`, { session: a, body: { transition: 'start' } })
      const both = await twoWays('twovote')
      expect(
        (await call('PUT', `${at}/review`, { ...as(both.mail), body: { vote: 'for' } })).status,
      ).toBe(200)
      // Their review shows as theirs, and the queue has it done, under the other sign-in too.
      expect((await call('GET', at, as(both.person))).body.review).toMatchObject({
        mine: { vote: 'for' },
        submitted: 1,
      })
      expect(
        (await call('GET', '/api/admin/f/reviews', as(both.person))).body.reviews,
      ).toMatchObject([{ formId: id, responseId: rid, done: true }])
      // Changing it from the other sign-in changes the same review, not a second vote.
      expect(
        (
          await call('PUT', `${at}/review`, {
            ...as(both.person),
            body: { vote: 'against', comment: 'A made-up second thought.' },
          })
        ).status,
      ).toBe(200)
      // Sealed under the id the row is kept under, so it opens under both sign-ins.
      for (const session of [both.person, both.mail])
        expect((await call('GET', at, as(session))).body.review).toMatchObject({
          mine: { vote: 'against', comment: 'A made-up second thought.' },
        })
      expect(await reviewRows(rid)).toEqual([
        { reviewer: both.ids[0], status: 'submitted', vote: 'against' },
      ])
      expect((await call('GET', at, { session: a })).body.review).toMatchObject({ submitted: 1 })
      // And a conflict declared now replaces that same review.
      expect((await call('POST', `${at}/review/conflict`, as(both.person))).status).toBe(200)
      expect(await reviewRows(rid)).toEqual([
        { reviewer: both.ids[0], status: 'conflicted', vote: null },
      ])
    })

    it('keeps a released round in the queue for a person who reviewed it by the other sign-in', async () => {
      const { rid, at } = await received(voted({ quorum: 1 }))
      const a = await reviewer('tworeleasea')
      await call('POST', `${at}/move`, { session: a, body: { transition: 'start' } })
      const both = await twoWays('tworelease')
      await call('PUT', `${at}/review`, { ...as(both.mail), body: { vote: 'for' } })
      const secretary = await signedIn(env.DB, { roles: ['secretary'] })
      expect((await call('POST', `${at}/review/release`, { session: secretary })).status).toBe(200)
      expect(
        (await call('GET', '/api/admin/f/reviews', as(both.person))).body.reviews,
      ).toMatchObject([{ responseId: rid, done: true, released: true }])
    })

    it('lets only one of two writes sent at once from the two sign-ins through', async () => {
      const definition = voted()
      const sdb = await sealedDb(env.DB)
      const viewers = async (name: string) => {
        const both = await twoWays(name)
        const roles = ['central_team'] as const
        const permissions = permissionsFor(roles)
        return both.ids.map((id) => ({ id, name: 'Test Organiser', roles, permissions }))
      }
      const started = async () => {
        const { rid, at } = await received(definition)
        const a = await reviewer(`racea${rid.slice(0, 6)}`)
        await call('POST', `${at}/move`, { session: a, body: { transition: 'start' } })
        return rid
      }
      // Two votes at once: one is saved, the other refused, and one vote is counted.
      const votes = await started()
      const [mail, person] = await viewers('racevote')
      const saved = await Promise.all([
        saveReview(sdb, definition, votes, mail!, { vote: 'for' }),
        saveReview(sdb, definition, votes, person!, { vote: 'against' }),
      ])
      expect(saved.filter((r) => r === 'saved')).toHaveLength(1)
      expect(await reviewRows(votes)).toHaveLength(1)
      // A conflict and a vote at once: never a vote counted beside the conflict.
      const mixed = await started()
      const [mail2, person2] = await viewers('racemixed')
      await Promise.all([
        declareConflict(sdb, definition, mixed, mail2!),
        saveReview(sdb, definition, mixed, person2!, { vote: 'for' }),
      ])
      const rows = await reviewRows(mixed)
      expect(rows).toHaveLength(1)
      // The other way round: a vote then a conflict from the other sign-in, and two conflicts.
      const reverse = await started()
      const [mail3, person3] = await viewers('racereverse')
      await Promise.all([
        saveReview(sdb, definition, reverse, person3!, { vote: 'for' }),
        declareConflict(sdb, definition, reverse, mail3!),
      ])
      expect(await reviewRows(reverse)).toHaveLength(1)
      const twice = await started()
      const [mail4, person4] = await viewers('racetwice')
      await Promise.all([
        declareConflict(sdb, definition, twice, mail4!),
        declareConflict(sdb, definition, twice, person4!),
      ])
      expect(await reviewRows(twice)).toMatchObject([{ status: 'conflicted' }])
    })

    it('leaves a response out of an export, and refuses its deletion, under either sign-in', async () => {
      const { id, rid, at } = await received(voted())
      const a = await reviewer('twoexporta')
      await call('POST', `${at}/move`, { session: a, body: { transition: 'start' } })
      const both = await twoWays('twoexport', ['secretary'])
      await env.DB.prepare(
        `INSERT INTO forms_reviews (id, round_id, response_id, reviewer, reviewer_name, status, at)
         SELECT ?, id, response_id, ?, 'p0.Test Organiser', 'conflicted', unixepoch() FROM forms_review_rounds WHERE response_id = ?`,
      )
        .bind(crypto.randomUUID(), both.ids[1], rid)
        .run()
      expect(await reviewRows(rid)).toHaveLength(1)
      for (const session of [both.mail, both.person]) {
        expect(
          (await call('GET', `/api/admin/f/${id}/responses/export`, as(session))).body,
        ).toMatchObject({ responses: [] })
        expect(await call('POST', `${at}/delete`, as(session))).toMatchObject({
          status: 403,
          body: { data: { error: 'conflicted' } },
        })
      }
    })
  })
})

describe('approving alone through the routes', () => {
  // Nobody else can approve forms here: no other person, and no other live mail session. The
  // file's other approver comes back afterwards.
  beforeAll(async () => {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions'),
      env.DB.prepare('DELETE FROM role_assignments'),
      env.DB.prepare('DELETE FROM people'),
    ])
  })
  afterAll(async () => {
    await addOtherApprover(env.DB)
  })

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

  async function asked(editor: string): Promise<string> {
    const created = await call('POST', '/api/admin/f', {
      session: editor,
      body: { slug: sampleSlug(), settings },
    })
    const id = created.body.id as string
    await call('PUT', `/api/admin/f/${id}/draft`, {
      session: editor,
      body: { revision: 1, definition: plain, settings },
    })
    expect(
      await call('POST', `/api/admin/f/${id}/publish`, { session: editor, body: { revision: 2 } }),
    ).toMatchObject({ body: { result: 'awaiting_approval' } })
    return id
  }

  it('offers it, refuses it without the confirmation, then approves and audits it as alone', async () => {
    const editor = await signedIn(env.DB, { roles: ['secretary', 'trustee'] })
    const id = await asked(editor)
    expect((await call('GET', `/api/admin/f/${id}`, { session: editor })).body).toMatchObject({
      approval: { reasons: ['new_form'], alone: true },
      can: { approve: true },
    })
    expect(
      await call('POST', `/api/admin/f/${id}/approve`, { session: editor, body: { revision: 2 } }),
    ).toMatchObject({ status: 428, body: { error: 'confirm_required' } })
    expect(
      await call('POST', `/api/admin/f/${id}/approve`, {
        session: editor,
        body: { revision: 2, confirmedAlone: true },
      }),
    ).toMatchObject({ status: 200, body: { ok: true, result: 'published', number: 1 } })
    const audit = await env.DB.prepare(`SELECT action FROM audit_log WHERE target_id = ?`)
      .bind(id)
      .all<{ action: string }>()
    expect(audit.results.map((r) => r.action)).toContain('approve_form_version_alone')
    expect(audit.results.map((r) => r.action)).not.toContain('approve_form_version')
  })

  it('does not offer it, and refuses it, once someone else can approve', async () => {
    const editor = await signedIn(env.DB, { roles: ['secretary', 'trustee'] })
    const id = await asked(editor)
    await signedIn(env.DB, { roles: ['trustee'], subject: 'usr_testotherapprover' })
    expect((await call('GET', `/api/admin/f/${id}`, { session: editor })).body).toMatchObject({
      approval: { alone: false },
    })
    expect(
      await call('POST', `/api/admin/f/${id}/approve`, {
        session: editor,
        body: { revision: 2, confirmedAlone: true },
      }),
    ).toMatchObject({ status: 403, body: { error: 'same_person' } })
  })

  it('does not show approving alone to an approver who neither asked for it nor changed it', async () => {
    await env.DB.prepare('DELETE FROM sessions').run()
    const editor = await signedIn(env.DB, { roles: ['secretary', 'trustee'] })
    const id = await asked(editor)
    await env.DB.prepare('DELETE FROM sessions').run()
    const other = await signedIn(env.DB, { roles: ['trustee'], subject: 'usr_testsoleapprover' })
    expect((await call('GET', `/api/admin/f/${id}`, { session: other })).body).toMatchObject({
      approval: { alone: false },
    })
  })
})
