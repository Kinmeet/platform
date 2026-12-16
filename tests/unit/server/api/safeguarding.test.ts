import { env } from 'cloudflare:test'
import { createApp, createRouter, toWebHandler, type EventHandler, type H3Event } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import adminAccess from '../../../../server/middleware/10.admin-sign-in'
import publicPost from '../../../../server/api/f/[slug].post'
import handOverHandler from '../../../../server/api/admin/f/[id]/responses/[rid]/safeguarding.post'
import listHandler from '../../../../server/api/admin/safeguarding/index.get'
import itemHandler from '../../../../server/api/admin/safeguarding/[id]/index.get'
import statusHandler from '../../../../server/api/admin/safeguarding/[id]/status.post'
import notesHandler from '../../../../server/api/admin/safeguarding/[id]/notes.post'
import meHandler from '../../../../server/api/admin/me.get'
import { storeFromEnv, type HandedOverItem } from '../../../../server/safeguarding/store'
import { unopenedFor } from '../../../../server/safeguarding/view'
import type { Actor } from '../../../../server/utils/auth/actor'
import type { RateLimiter } from '../../../../server/utils/forms/rate-limit'
import { p4Roles, type P4Role } from '../../../../shared/privacy/roles'
import { openForm, trusteeAnswers } from '../../helpers/forms-v2'
import { makeTestKey } from '../safeguarding/test-key'
import { SEALING_ENV } from '../../helpers/sealed-db'
import { AUTH_ENV, TEST_ACTOR, cookie, signedIn } from '../utils/auth/signed-in'

// The acting safeguarding lead's view (#93, SRV-01): the list and one item, behind the real admin
// middleware, and the count on /api/admin/me. Made-up test data and Cloudflare's documented dummy
// Turnstile values only. The store refuses deletes, so each test uses fresh ids, and assertions
// look only at the items a test made.
const ORIGIN = 'https://kinmeet-staging.kinmeet.workers.dev'
const HOST = 'kinmeet-staging.kinmeet.workers.dev'
const allow: RateLimiter = { limit: async () => ({ success: true }) }
const RECEIVED = 1_793_000_000
const DISCLOSURE = 'A made-up disclosure for a test.'

type Reply = Record<string, unknown> & { ok?: boolean; error?: string }

let key: string
let siteverify: { success: boolean; hostname?: string; action?: string }
const logs: string[] = []

beforeEach(() => {
  key = makeTestKey()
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
    ['post', '/api/f/:slug', publicPost],
    ['post', '/api/admin/f/:id/responses/:rid/safeguarding', handOverHandler],
    ['get', '/api/admin/safeguarding', listHandler],
    ['get', '/api/admin/safeguarding/:id', itemHandler],
    ['post', '/api/admin/safeguarding/:id/status', statusHandler],
    ['post', '/api/admin/safeguarding/:id/notes', notesHandler],
    ['get', '/api/admin/me', meHandler],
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
    env: more,
    headers: extra = {},
  }: { body?: unknown; session?: string; env?: object; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = {
    Origin: ORIGIN,
    'CF-Connecting-IP': '192.0.2.10',
    ...extra,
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
          FORM_RATE_LIMITER: allow,
          FORM_GLOBAL_RATE_LIMITER: allow,
          SAFEGUARDING_KEY: key,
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

/** Every role but the lead's, one at a time and all together. */
const everyoneElse: P4Role[][] = [
  ...p4Roles.filter((role) => role !== 'safeguarding_lead').map((role) => [role]),
  p4Roles.filter((role) => role !== 'safeguarding_lead'),
]

const lead = (options: { fresh?: boolean; roles?: P4Role[] } = {}) =>
  signedIn(env.DB, { roles: ['safeguarding_lead'], ...options })

async function handedOver(handedOverAt = RECEIVED + 10): Promise<HandedOverItem> {
  const item: HandedOverItem = {
    id: crypto.randomUUID(),
    sourceForm: 'form',
    content: JSON.stringify({
      form: 'sample-form',
      version: 1,
      address: 'test.fox@example.org',
      answers: [{ question: 'Anything else?', answer: DISCLOSURE }],
    }),
    receivedAt: RECEIVED,
    handedOverAt,
  }
  const store = await storeFromEnv({ DB: env.DB, SAFEGUARDING_KEY: key })
  await store!.insert(item)
  return item
}

async function openings(id: string) {
  const { results } = await env.DB.prepare(
    `SELECT actor, action, target_table FROM audit_log
     WHERE action = 'open_safeguarding_item' AND target_id = ?`,
  )
    .bind(id)
    .all()
  return results
}

type Listed = { id: string; handedOverAt: number; opened: boolean }
const listedOnly = (body: Reply, ids: string[]) =>
  (body.items as Listed[]).filter((item) => ids.includes(item.id))

describe('the safeguarding lead’s list', () => {
  it('shows the lead ids, times and whether each was opened, newest first, never content', async () => {
    const older = await handedOver(RECEIVED + 10)
    const newer = await handedOver(RECEIVED + 20)
    const reply = await call('GET', '/api/admin/safeguarding', { session: await lead() })
    expect(reply.status).toBe(200)
    expect(reply.headers.get('Cache-Control')).toBe('no-store')
    expect(listedOnly(reply.body, [older.id, newer.id])).toEqual([
      { id: newer.id, handedOverAt: RECEIVED + 20, opened: false, status: 'new', lastNoteAt: null },
      { id: older.id, handedOverAt: RECEIVED + 10, opened: false, status: 'new', lastNoteAt: null },
    ])
    // The board's numbers come with it: counts only.
    expect(Object.keys(reply.body.numbers as object).sort()).toEqual(
      ['closed', 'from', 'open', 'passedOn', 'to'].sort(),
    )
    expect(JSON.stringify(reply.body)).not.toContain(DISCLOSURE)
  })

  it('refuses everyone without safeguarding.read, whatever else they hold', async () => {
    await handedOver()
    for (const roles of everyoneElse) {
      const session = await signedIn(env.DB, { roles })
      const reply = await call('GET', '/api/admin/safeguarding', { session })
      expect(reply).toMatchObject({ status: 403, body: { data: { error: 'forbidden' } } })
      expect(reply.headers.get('Cache-Control')).toBe('no-store')
    }
    expect((await call('GET', '/api/admin/safeguarding')).status).toBe(401)
  })

  it('asks the lead to confirm with a passkey first', async () => {
    expect(
      await call('GET', '/api/admin/safeguarding', { session: await lead({ fresh: false }) }),
    ).toMatchObject({ status: 403, body: { data: { error: 'step_up_required' } } })
  })

  it('fails closed without a usable key', async () => {
    const reply = await call('GET', '/api/admin/safeguarding', {
      session: await lead(),
      env: { SAFEGUARDING_KEY: undefined },
    })
    expect(reply).toMatchObject({ status: 503, body: { data: { error: 'unavailable' } } })
    expect(reply.headers.get('Cache-Control')).toBe('no-store')
    expect(logs).toContain(JSON.stringify({ code: 'safeguarding_store_unavailable' }))
  })

  it('refuses a request another site started, and allows the page’s own (SRV-08)', async () => {
    const session = await lead()
    for (const site of ['cross-site', 'same-site', 'none'])
      expect(
        (
          await call('GET', '/api/admin/safeguarding', {
            session,
            headers: { 'Sec-Fetch-Site': site },
          })
        ).status,
      ).toBe(403)
    expect(
      (
        await call('GET', '/api/admin/safeguarding', {
          session,
          headers: { 'Sec-Fetch-Site': 'same-origin' },
        })
      ).status,
    ).toBe(200)
  })
})

describe('opening one item', () => {
  it('decrypts it for the lead, audited first, and marks it opened', async () => {
    const item = await handedOver()
    const session = await lead()
    const reply = await call('GET', `/api/admin/safeguarding/${item.id}`, { session })
    expect(reply.status).toBe(200)
    expect(reply.headers.get('Cache-Control')).toBe('no-store')
    expect(reply.body).toEqual({ ok: true, item: { ...item, status: 'new', notes: [] } })
    expect(await openings(item.id)).toEqual([
      { actor: TEST_ACTOR, action: 'open_safeguarding_item', target_table: 'safeguarding_items' },
    ])
    const listed = await call('GET', '/api/admin/safeguarding', { session })
    expect(listedOnly(listed.body, [item.id])).toEqual([
      {
        id: item.id,
        handedOverAt: item.handedOverAt,
        opened: true,
        status: 'new',
        lastNoteAt: null,
      },
    ])
  })

  it('refuses anyone else, and writes no audit entry for them', async () => {
    const item = await handedOver()
    for (const roles of everyoneElse) {
      const session = await signedIn(env.DB, { roles })
      const reply = await call('GET', `/api/admin/safeguarding/${item.id}`, { session })
      expect(reply.status).toBe(403)
      expect(JSON.stringify(reply.body)).not.toContain(DISCLOSURE)
    }
    const stale = await lead({ fresh: false })
    expect(
      (await call('GET', `/api/admin/safeguarding/${item.id}`, { session: stale })).status,
    ).toBe(403)
    expect(await openings(item.id)).toEqual([])
  })

  it('opens nothing for a link from another site, and records nothing', async () => {
    const item = await handedOver()
    const reply = await call('GET', `/api/admin/safeguarding/${item.id}`, {
      session: await lead(),
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    })
    expect(reply.status).toBe(403)
    expect(await openings(item.id)).toEqual([])
  })

  it('fails closed without a usable key, recording nothing', async () => {
    const item = await handedOver()
    const reply = await call('GET', `/api/admin/safeguarding/${item.id}`, {
      session: await lead(),
      env: { SAFEGUARDING_KEY: undefined },
    })
    expect(reply).toMatchObject({ status: 503, body: { data: { error: 'unavailable' } } })
    expect(await openings(item.id)).toEqual([])
  })

  it('answers 404 for an id of the wrong shape, before the store is asked', async () => {
    const reply = await call('GET', `/api/admin/safeguarding/${encodeURIComponent("x' OR 1")}`, {
      session: await lead(),
    })
    expect(reply.status).toBe(404)
  })

  it('answers 404 for an item that is not there, with no audit entry', async () => {
    const id = crypto.randomUUID()
    expect(
      await call('GET', `/api/admin/safeguarding/${id}`, { session: await lead() }),
    ).toMatchObject({ status: 404, body: { data: { error: 'not_found' } } })
    expect(await openings(id)).toEqual([])
  })

  it('answers 503 when the record can’t be decrypted, and leaves it unopened and counted', async () => {
    const item = await handedOver()
    const session = await lead()
    const countBefore = (await call('GET', '/api/admin/me', { session })).body.safeguardingUnopened
    const reply = await call('GET', `/api/admin/safeguarding/${item.id}`, {
      session,
      env: { SAFEGUARDING_KEY: makeTestKey() },
    })
    expect(reply).toMatchObject({ status: 503, body: { data: { error: 'unavailable' } } })
    expect(reply.headers.get('Cache-Control')).toBe('no-store')
    expect(JSON.stringify(reply.body)).not.toContain(DISCLOSURE)
    expect(logs).toEqual([JSON.stringify({ code: 'safeguarding_open_failed', item: item.id })])
    // Nobody read it, so it must not look dealt with (Ezra, #244).
    expect(await openings(item.id)).toEqual([])
    const listed = await call('GET', '/api/admin/safeguarding', { session })
    expect(listedOnly(listed.body, [item.id])).toMatchObject([{ opened: false }])
    expect((await call('GET', '/api/admin/me', { session })).body.safeguardingUnopened).toBe(
      countBefore,
    )
  })
})

async function audited(id: string, action: string) {
  const { results } = await env.DB.prepare(
    `SELECT actor FROM audit_log WHERE action = ? AND target_id = ?`,
  )
    .bind(action, id)
    .all()
  return results
}

describe("the lead's casework (design D)", () => {
  const NOTE = 'Made-up note: replied by email.'

  it('lets the lead set where an item is up to, audited, and shows it in the list', async () => {
    const item = await handedOver()
    const session = await lead()
    const reply = await call('POST', `/api/admin/safeguarding/${item.id}/status`, {
      session,
      body: { status: 'handling' },
    })
    expect(reply).toMatchObject({ status: 200, body: { ok: true, status: 'handling' } })
    expect(reply.headers.get('Cache-Control')).toBe('no-store')
    expect(await audited(item.id, 'set_safeguarding_status')).toEqual([{ actor: TEST_ACTOR }])
    const listed = await call('GET', '/api/admin/safeguarding', { session })
    expect(listedOnly(listed.body, [item.id])).toMatchObject([{ status: 'handling' }])
  })

  it('adds a sealed note, returns it with the item, and never logs its words', async () => {
    const item = await handedOver()
    const session = await lead()
    const added = await call('POST', `/api/admin/safeguarding/${item.id}/notes`, {
      session,
      body: { text: `  ${NOTE}  ` },
    })
    expect(added).toMatchObject({ status: 200, body: { ok: true, note: { text: NOTE } } })
    expect(await audited(item.id, 'add_safeguarding_note')).toEqual([{ actor: TEST_ACTOR }])
    const opened = await call('GET', `/api/admin/safeguarding/${item.id}`, { session })
    expect((opened.body.item as { notes: { text: string }[] }).notes.map((n) => n.text)).toEqual([
      NOTE,
    ])
    expect(logs.join('\n')).not.toContain('Made-up note')
  })

  it('refuses a stage or a note that is not well formed', async () => {
    const item = await handedOver()
    const session = await lead()
    for (const body of [{ status: 'done' }, {}, { status: 'closed', extra: 1 }])
      expect(
        (await call('POST', `/api/admin/safeguarding/${item.id}/status`, { session, body })).status,
      ).toBe(400)
    for (const body of [{ text: '   ' }, { text: 'x'.repeat(4001) }, {}, { text: 1 }])
      expect(
        (await call('POST', `/api/admin/safeguarding/${item.id}/notes`, { session, body })).status,
      ).toBe(400)
    expect(await audited(item.id, 'add_safeguarding_note')).toEqual([])
    expect(await audited(item.id, 'set_safeguarding_status')).toEqual([])
  })

  it('refuses everyone but the lead, a stale passkey and another site, changing nothing', async () => {
    const item = await handedOver()
    const sessions = [
      ...(await Promise.all(everyoneElse.map((roles) => signedIn(env.DB, { roles })))),
      await lead({ fresh: false }),
    ]
    for (const session of sessions) {
      for (const [path, body] of [
        ['status', { status: 'closed' }],
        ['notes', { text: NOTE }],
      ] as const)
        expect(
          (await call('POST', `/api/admin/safeguarding/${item.id}/${path}`, { session, body }))
            .status,
        ).toBe(403)
    }
    const crossSite = await call('POST', `/api/admin/safeguarding/${item.id}/notes`, {
      session: await lead(),
      body: { text: NOTE },
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    })
    expect(crossSite.status).toBe(403)
    expect(await audited(item.id, 'add_safeguarding_note')).toEqual([])
    expect(await audited(item.id, 'set_safeguarding_status')).toEqual([])
  })

  it('answers 404 for an item that is not there', async () => {
    const id = crypto.randomUUID()
    const session = await lead()
    expect(
      (
        await call('POST', `/api/admin/safeguarding/${id}/status`, {
          session,
          body: { status: 'closed' },
        })
      ).status,
    ).toBe(404)
    expect(
      (await call('POST', `/api/admin/safeguarding/${id}/notes`, { session, body: { text: NOTE } }))
        .status,
    ).toBe(404)
  })
})

describe('the count on the admin home', () => {
  async function unopened(session: string) {
    return (await call('GET', '/api/admin/me', { session })).body.safeguardingUnopened
  }

  it('tells the lead how many items wait unopened, even before a passkey check', async () => {
    const stale = await lead({ fresh: false })
    const before = (await unopened(stale)) as number
    const item = await handedOver()
    expect(await unopened(stale)).toBe(before + 1)
    await call('GET', `/api/admin/safeguarding/${item.id}`, { session: await lead() })
    expect(await unopened(stale)).toBe(before)
  })

  it('says the count is unknown, rather than nothing, when it can’t be read', async () => {
    const holder = { permissions: new Set(['safeguarding.read']) } as unknown as Actor
    const other = { permissions: new Set(['submissions.read']) } as unknown as Actor
    const failing = {
      prepare() {
        throw new Error('made_up_outage')
      },
    }
    const event = (DB: unknown) =>
      ({ context: { cloudflare: { env: { DB } } } }) as unknown as H3Event
    expect(await unopenedFor(event(failing), holder)).toBe('unknown')
    expect(await unopenedFor(event(undefined), holder)).toBe('unknown')
    expect(await unopenedFor(event(failing), other)).toBeNull()
    expect(logs).toContain(JSON.stringify({ code: 'safeguarding_count_failed' }))
  })

  it('counts even when the key is missing, so a waiting item is never silent', async () => {
    await handedOver()
    const reply = await call('GET', '/api/admin/me', {
      session: await lead(),
      env: { SAFEGUARDING_KEY: undefined },
    })
    expect(reply.body.safeguardingUnopened).toBeGreaterThan(0)
  })

  it('is null for everyone else', async () => {
    await handedOver()
    const team = await signedIn(env.DB, { roles: ['central_team', 'secretary'] })
    expect(await unopened(team)).toBeNull()
  })
})

describe('from hand-over to the lead', () => {
  it('lets the lead open what a central team member passed to safeguarding', async () => {
    const session = await lead()
    const before = new Set(
      ((await call('GET', '/api/admin/safeguarding', { session })).body.items as Listed[]).map(
        (item) => item.id,
      ),
    )
    const { id, slug } = await openForm(env.DB)
    siteverify.action = slug
    const answers = { ...trusteeAnswers(), why: DISCLOSURE }
    const sent = await call('POST', `/api/f/${slug}`, {
      body: {
        submissionId: crypto.randomUUID(),
        version: 1,
        locale: 'en-GB',
        answers,
        turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX',
      },
    })
    expect(sent.status).toBe(201)
    const response = await env.DB.prepare('SELECT id FROM forms_responses WHERE form_id = ?')
      .bind(id)
      .first<{ id: string }>()
    const secretary = await signedIn(env.DB, { roles: ['secretary'] })
    const passed = await call('POST', `/api/admin/f/${id}/responses/${response!.id}/safeguarding`, {
      session: secretary,
    })
    expect(passed.status).toBe(200)

    const listed = await call('GET', '/api/admin/safeguarding', { session })
    const added = (listed.body.items as Listed[]).filter((item) => !before.has(item.id))
    expect(added).toMatchObject([{ opened: false }])
    const opened = await call('GET', `/api/admin/safeguarding/${added[0]!.id}`, { session })
    expect(opened.status).toBe(200)
    expect((opened.body.item as HandedOverItem).content).toContain(DISCLOSURE)
  })
})
