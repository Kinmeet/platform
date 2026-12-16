import { env } from 'cloudflare:test'
import { createApp, createRouter, toWebHandler } from 'h3'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import adminAccess from '../../../../server/middleware/10.admin-sign-in'
import replyHandler from '../../../../server/api/admin/f/[id]/responses/[rid]/reply.post'
import responseHandler from '../../../../server/api/admin/f/[id]/responses/[rid].get'
import helloHandler from '../../../../server/api/admin/hello.get'
import { REPLIES_PER_HOUR } from '../../../../server/forms/hello-replies'
import { storeResponse } from '../../../../server/forms/responses'
import { findForm, liveVersion } from '../../../../server/forms/store'
import { sayHello, sayHelloSettings } from '../../../../shared/forms/seeds/say-hello'
import { trusteeApplication } from '../../../../shared/forms/seeds/trustee-application'
import type { P4Role } from '../../../../shared/privacy/roles'
import { addOtherApprover, openForm, trusteeAnswers } from '../../helpers/forms-v2'
import { SEALING_ENV, sealedDb } from '../../helpers/sealed-db'
import { AUTH_ENV, TEST_SUBJECT, cookie, signedIn } from '../utils/auth/signed-in'

// POST /api/admin/f/:id/responses/:rid/reply (ADR-0021, #396), behind the real admin middleware.
// Made-up test data only.
const ORIGIN = 'https://kinmeet-staging.kinmeet.workers.dev'

function app() {
  const router = createRouter()
  router.post('/api/admin/f/:id/responses/:rid/reply', replyHandler)
  router.get('/api/admin/f/:id/responses/:rid', responseHandler)
  router.get('/api/admin/hello', helloHandler)
  const instance = createApp()
  instance.use(adminAccess)
  instance.use(router)
  return toWebHandler(instance)
}

async function call(
  path: string,
  roles: P4Role[] | null,
  { body, env: more = {} }: { body?: unknown; env?: Record<string, unknown> } = {},
) {
  const headers: Record<string, string> = { Origin: ORIGIN, 'Sec-Fetch-Site': 'same-origin' }
  if (roles) headers.Cookie = cookie(await signedIn(env.DB, { roles }))
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await app()(
    new Request(`${ORIGIN}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    {
      cloudflare: {
        env: {
          DB: env.DB,
          SITE_ORIGIN: ORIGIN,
          KINMEET_ENV: 'staging',
          ...SEALING_ENV,
          ...AUTH_ENV,
          ...more,
        },
      },
    },
  )
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

beforeAll(async () => {
  await addOtherApprover(env.DB)
})

async function message(definition = sayHello, settings = sayHelloSettings) {
  const made = await openForm(env.DB, { definition, settings })
  const form = (await findForm(env.DB, made.id))!
  const version = (await liveVersion(env.DB, form))!
  const submissionId = crypto.randomUUID()
  const stored = await storeResponse(await sealedDb(env.DB), form, version, {
    submissionId,
    locale: 'en-GB',
    answers: {
      call_name: 'Sample Otter',
      respondent: 'sample.otter@example.org',
      message: 'Is there a meet near me?',
    } as never,
  })
  const row = await env.DB.prepare(`SELECT id FROM forms_responses WHERE submission_id = ?`)
    .bind(submissionId)
    .first<{ id: string }>()
  return { formId: made.id, id: row?.id ?? '', stored }
}

const replyPath = (m: { formId: string; id: string }) =>
  `/api/admin/f/${m.formId}/responses/${m.id}/reply`

describe('POST /api/admin/f/:id/responses/:rid/reply', () => {
  it('lets the central team reply, and shows the reply in the conversation', async () => {
    const m = await message()
    const sent = await call(replyPath(m), ['central_team'], {
      body: { text: 'Yes, there is one in the park on Saturdays.' },
    })
    expect(sent.status).toBe(200)
    // Staging captures: the page says nothing was really emailed.
    expect(sent.body).toMatchObject({ ok: true, captured: true })

    const read = await call(`/api/admin/f/${m.formId}/responses/${m.id}`, ['central_team'])
    expect(read.status).toBe(200)
    expect(read.body.mail).toEqual([
      expect.objectContaining({
        direction: 'out',
        text: 'Yes, there is one in the park on Saturdays.',
        // The same made-up person signs in for each call.
        byYou: true,
      }),
    ])
    const page = await call(`/api/admin/hello?form=${m.formId}&show=replied`, ['central_team'])
    expect(page.body).toMatchObject({ sending: 'capture', overview: { repliedTotal: 1 } })
  })

  it('refuses an empty or unprintable reply', async () => {
    const m = await message()
    for (const text of ['', '   ', 42, 'Hello\u0000']) {
      const { status, body } = await call(replyPath(m), ['central_team'], { body: { text } })
      expect(status).toBe(422)
      expect((body.data as { error?: string }).error).toBe('invalid')
    }
  })

  it('refuses someone who may not reply, and anyone signed out', async () => {
    const m = await message()
    const body = { text: 'Hello.' }
    expect((await call(replyPath(m), ['treasurer'], { body })).status).toBe(403)
    expect((await call(replyPath(m), null, { body })).status).toBe(401)
    // The chair may read responses but not reply to them.
    expect((await call(replyPath(m), ['chair'], { body })).status).toBe(403)
  })

  it('answers 503 on live when sending is not set up, and sends nothing', async () => {
    const m = await message()
    const binding = { send: vi.fn() }
    const { status, body } = await call(replyPath(m), ['central_team'], {
      body: { text: 'Hello.' },
      env: { KINMEET_ENV: 'live', MAIL: binding },
    })
    expect(status).toBe(503)
    expect((body.data as { error?: string }).error).toBe('sending_unavailable')
    expect(binding.send).not.toHaveBeenCalled()
  })

  it('answers 502 and stores nothing when the send fails', async () => {
    const m = await message()
    const binding = {
      send: vi
        .fn()
        .mockRejectedValue(Object.assign(new Error('x'), { code: 'E_RATE_LIMIT_EXCEEDED' })),
    }
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { status, body } = await call(replyPath(m), ['central_team'], {
      body: { text: 'Hello.' },
      env: { KINMEET_ENV: 'live', MAIL: binding, HELLO_EMAIL_FROM: 'hello@example.org' },
    })
    expect(status).toBe(502)
    expect((body.data as { error?: string }).error).toBe('send_failed')
    expect(error.mock.calls.flat().join(' ')).not.toContain('example.org')
    error.mockRestore()
    const kept = await env.DB.prepare(
      `SELECT count(*) AS n FROM mail_messages WHERE response_id = ?`,
    )
      .bind(m.id)
      .first<{ n: number }>()
    expect(kept!.n).toBe(0)
  })

  it('sends on live from hello@ to the address they gave', async () => {
    const m = await message()
    const binding = { send: vi.fn().mockResolvedValue({ messageId: 'cf-sample' }) }
    const { status, body } = await call(replyPath(m), ['central_team'], {
      body: { text: 'Hello from the central team.' },
      env: { KINMEET_ENV: 'live', MAIL: binding, HELLO_EMAIL_FROM: 'hello@example.org' },
    })
    expect(status).toBe(200)
    expect(body).toMatchObject({ ok: true, captured: false })
    expect(binding.send).toHaveBeenCalledWith(
      expect.objectContaining({
        from: { email: 'hello@example.org', name: 'Kinmeet' },
        to: 'sample.otter@example.org',
        replyTo: 'hello@example.org',
      }),
    )
  })

  it('answers only say hello messages', async () => {
    const made = await openForm(env.DB, { definition: trusteeApplication })
    const form = (await findForm(env.DB, made.id))!
    const version = (await liveVersion(env.DB, form))!
    const submissionId = crypto.randomUUID()
    await storeResponse(await sealedDb(env.DB), form, version, {
      submissionId,
      locale: 'en-GB',
      answers: trusteeAnswers() as never,
    })
    const row = await env.DB.prepare(`SELECT id FROM forms_responses WHERE submission_id = ?`)
      .bind(submissionId)
      .first<{ id: string }>()
    const binding = { send: vi.fn() }
    const { status, body } = await call(
      replyPath({ formId: made.id, id: row!.id }),
      ['secretary'],
      { body: { text: 'Hello.' }, env: { MAIL: binding } },
    )
    expect(status).toBe(422)
    expect((body.data as { error?: string }).error).toBe('not_hello')
    expect(binding.send).not.toHaveBeenCalled()
    // No such response on that form: the same 404 as for any other.
    const missing = await call(
      `/api/admin/f/${made.id}/responses/00000000-0000-4000-8000-000000000396/reply`,
      ['secretary'],
      { body: { text: 'Hello.' } },
    )
    expect(missing.status).toBe(404)
  })

  it('refuses someone with a conflict of interest on the message, and sends nothing', async () => {
    const m = await message()
    const round = crypto.randomUUID()
    const now = Math.floor(Date.now() / 1000)
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO forms_review_rounds (id, response_id, stage, opened_at) VALUES (?, ?, 'Sample stage', ?)`,
      ).bind(round, m.id, now),
      env.DB.prepare(
        `INSERT INTO forms_reviews (id, round_id, response_id, reviewer, reviewer_name, status, at)
         VALUES (?, ?, ?, ?, 'p0.Test Organiser', 'conflicted', ?)`,
      ).bind(crypto.randomUUID(), round, m.id, `mail:${TEST_SUBJECT}`, now),
    ])
    const binding = { send: vi.fn() }
    const { status, body } = await call(replyPath(m), ['central_team'], {
      body: { text: 'Hello.' },
      env: { KINMEET_ENV: 'live', MAIL: binding, HELLO_EMAIL_FROM: 'hello@example.org' },
    })
    expect(status).toBe(403)
    expect((body.data as { error?: string }).error).toBe('conflicted')
    expect(binding.send).not.toHaveBeenCalled()
    expect(await stored(m.id)).toBe(0)
  })

  it(`stops one person after ${REPLIES_PER_HOUR} replies in an hour, even sent all at once`, async () => {
    const m = await message()
    expect((await call(replyPath(m), ['central_team'], { body: { text: 'Hello.' } })).status).toBe(
      200,
    )
    // Made-up earlier replies by the same person, copied from the one just sent, leaving room
    // for two more.
    const fill = REPLIES_PER_HOUR - 2 - (await sentThisHour())
    await env.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
       INSERT INTO mail_messages (id, mailbox, direction, response_id, body, actor, provider_id, at, delete_after)
       SELECT lower(hex(randomblob(18))), mailbox, direction, response_id, body, actor, NULL, at, delete_after
       FROM mail_messages, n WHERE response_id = ?`,
    )
      .bind(fill, m.id)
      .run()
    const before = await stored(m.id)
    // Five at the same moment: only the two with room get through (Nadia, #411).
    const binding = { send: vi.fn().mockResolvedValue({ messageId: 'cf-sample' }) }
    const answers = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        call(replyPath(m), ['central_team'], {
          body: { text: `Made-up reply ${i}.` },
          env: { KINMEET_ENV: 'live', MAIL: binding, HELLO_EMAIL_FROM: 'hello@example.org' },
        }),
      ),
    )
    // Only two emails went out.
    expect(binding.send).toHaveBeenCalledTimes(2)
    expect(answers.map((a) => a.status).sort()).toEqual([200, 200, 429, 429, 429])
    for (const refused of answers.filter((a) => a.status === 429))
      expect((refused.body.data as { error?: string }).error).toBe('rate_limited')
    // A refused reply keeps nothing.
    expect(await stored(m.id)).toBe(before + 2)
    // Tidy up, so the made-up replies don't count against the other tests.
    await env.DB.prepare(`DELETE FROM mail_messages WHERE response_id = ?`).bind(m.id).run()
  })

  it("never puts the person's address in an answer", async () => {
    const m = await message()
    const sent = await call(replyPath(m), ['central_team'], { body: { text: 'Hello.' } })
    const page = await call(`/api/admin/hello?form=${m.formId}&show=replied`, ['central_team'])
    for (const answer of [sent, page]) expect(JSON.stringify(answer.body)).not.toContain('otter@')
  })
})

const stored = async (responseId: string) =>
  (await env.DB.prepare(`SELECT count(*) AS n FROM mail_messages WHERE response_id = ?`)
    .bind(responseId)
    .first<{ n: number }>())!.n

const sentThisHour = async () =>
  (await env.DB.prepare(
    `SELECT count(*) AS n FROM mail_messages WHERE direction = 'out' AND actor = ? AND at > ?`,
  )
    .bind(`mail:${TEST_SUBJECT}`, Math.floor(Date.now() / 1000) - 3600)
    .first<{ n: number }>())!.n
