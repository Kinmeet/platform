import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'
import { HELLO_PAGE, helloOverview } from '../../../../server/forms/hello'
import { PREVIEW_MAX, helloFields, previewOf } from '../../../../shared/forms/hello'
import { deleteResponse, recordEvent, storeResponse } from '../../../../server/forms/responses'
import { findForm, liveVersion } from '../../../../server/forms/store'
import { openRoundStatement } from '../../../../server/forms/reviews'
import { deleteExpiredRows } from '../../../../server/utils/db/deletion'
import { addMonths } from '../../../../server/utils/retention'
import { sayHello, sayHelloSettings } from '../../../../shared/forms/seeds/say-hello'
import { trusteeApplication } from '../../../../shared/forms/seeds/trustee-application'
import { EDITOR, addOtherApprover, openForm } from '../../helpers/forms-v2'
import { sealedDb } from '../../helpers/sealed-db'

// The say hello page's overview (the founder's choice of 16 December 2026), on the test
// database the migrations made. Made-up names and messages only.

const NOW = Math.floor(Date.now() / 1000)
const DAY = 24 * 60 * 60

beforeAll(async () => {
  await addOtherApprover(env.DB)
})

async function helloForm() {
  const made = await openForm(env.DB, { definition: sayHello, settings: sayHelloSettings })
  const form = (await findForm(env.DB, made.id))!
  const version = (await liveVersion(env.DB, form))!
  return { form, version }
}

async function send(
  hello: Awaited<ReturnType<typeof helloForm>>,
  callName: string,
  message: string,
  at: number,
): Promise<string> {
  const submissionId = crypto.randomUUID()
  const stored = await storeResponse(
    await sealedDb(env.DB),
    hello.form,
    hello.version,
    {
      submissionId,
      locale: 'en-GB',
      answers: { call_name: callName, respondent: 'sample.otter@example.org', message } as never,
    },
    at,
  )
  expect(stored).toEqual({ result: 'stored' })
  const row = await env.DB.prepare(`SELECT id FROM forms_responses WHERE submission_id = ?`)
    .bind(submissionId)
    .first<{ id: string }>()
  return row!.id
}

const auditCount = async (formId: string) =>
  (
    await env.DB.prepare(
      `SELECT count(*) AS n FROM audit_log WHERE action = 'view_say_hello' AND target_id = ?`,
    )
      .bind(formId)
      .first<{ n: number }>()
  )?.n ?? 0

describe('helloFields', () => {
  it('finds the call name by its nickname hint and the message as the first long text', () => {
    expect(helloFields(sayHello)).toEqual({ name: 'call_name', message: 'message' })
  })

  it('falls back to the first short text, and says when there is none', () => {
    const renamed = structuredClone(sayHello)
    const [first] = renamed.pages[0]!.items
    if (first?.kind === 'question') {
      first.id = 'what_to_call_you'
      delete first.autocomplete
    }
    expect(helloFields(renamed).name).toBe('what_to_call_you')
    expect(helloFields({ format: 1, pages: [{ id: 'p', title: 'P', items: [] }] })).toEqual({
      name: null,
      message: null,
    })
  })

  it('finds the first long text in any form', () => {
    expect(helloFields(trusteeApplication).message).toBe('why')
  })
})

describe('previewOf', () => {
  it('puts the message on one line and cuts a long one at a word', () => {
    expect(previewOf('Hello there.\n\nA second line.')).toBe('Hello there. A second line.')
    const long = 'word '.repeat(60)
    const cut = previewOf(long)!
    expect(cut.length).toBeLessThanOrEqual(PREVIEW_MAX + 1)
    expect(cut.endsWith('word…')).toBe(true)
    expect(previewOf(42)).toBeNull()
  })
})

describe('helloOverview', () => {
  it('counts waiting and kept messages, and lists the waiting ones oldest first', async () => {
    const hello = await helloForm()
    const otter = await send(hello, 'Sample Otter', 'Is there a meet near me?', NOW - 9 * DAY)
    const kestrel = await send(hello, 'Test Kestrel', 'Hello!', NOW - 2 * DAY)
    const wren = await send(hello, 'Sample Wren', 'Thanks for the meet.', NOW - 20 * DAY)
    expect(await recordEvent(env.DB, hello.version, wren, 'replied', EDITOR, NOW - 19 * DAY)).toBe(
      'recorded',
    )
    const sdb = await sealedDb(env.DB)

    const waiting = await helloOverview(sdb, hello.form.id, EDITOR, { now: NOW })
    expect(waiting).toMatchObject({
      waiting: 2,
      kept: 3,
      repliedTotal: 1,
      oldestWaiting: NOW - 9 * DAY,
      show: 'waiting',
      more: false,
    })
    expect(waiting.messages.map((m) => [m.id, m.callName, m.preview])).toEqual([
      [otter, 'Sample Otter', 'Is there a meet near me?'],
      [kestrel, 'Test Kestrel', 'Hello!'],
    ])

    const replied = await helloOverview(sdb, hello.form.id, EDITOR, { show: 'replied', now: NOW })
    expect(replied.messages.map((m) => [m.id, m.repliedAt])).toEqual([[wren, NOW - 19 * DAY]])

    const all = await helloOverview(sdb, hello.form.id, EDITOR, { show: 'all', now: NOW })
    expect(all.messages.map((m) => m.id)).toEqual([kestrel, otter, wren])

    // Anything else is the waiting list.
    expect((await helloOverview(sdb, hello.form.id, EDITOR, { show: 'x', now: NOW })).show).toBe(
      'waiting',
    )
  })

  it('names the next deletion date and how many are due within 30 days', async () => {
    const hello = await helloForm()
    const sdb = await sealedDb(env.DB)
    expect((await helloOverview(sdb, hello.form.id, EDITOR, { now: NOW })).nextDeletion).toBeNull()
    const old = NOW - 360 * DAY
    await send(hello, 'Example Moth', 'An old message.', old)
    await send(hello, 'Sample Fox', 'A new message.', NOW)
    const { nextDeletion } = await helloOverview(sdb, hello.form.id, EDITOR, { now: NOW })
    expect(nextDeletion).toEqual({ at: addMonths(old, 12), soon: 1 })
  })

  it('leaves out a message past its deletion date before the job deletes it', async () => {
    const hello = await helloForm()
    await send(hello, 'Example Heron', 'A message.', NOW - 400 * DAY)
    const overview = await helloOverview(await sealedDb(env.DB), hello.form.id, EDITOR, {
      show: 'all',
      now: NOW,
    })
    expect(overview).toMatchObject({ waiting: 0, kept: 0, messages: [] })
  })

  it('leaves out a message the reader declared a conflict of interest on', async () => {
    const hello = await helloForm()
    const otter = await send(hello, 'Sample Otter', 'One.', NOW - DAY)
    const kestrel = await send(hello, 'Test Kestrel', 'Two.', NOW)
    await env.DB.batch([
      openRoundStatement(env.DB, otter, 'received', NOW),
      env.DB.prepare(
        `INSERT INTO forms_reviews (id, round_id, response_id, reviewer, reviewer_name, status, at)
         SELECT ?, id, ?, ?, 'p0.Test Editor', 'conflicted', ? FROM forms_review_rounds
         WHERE response_id = ?`,
      ).bind(crypto.randomUUID(), otter, EDITOR, NOW, otter),
    ])
    const sdb = await sealedDb(env.DB)
    const mine = await helloOverview(sdb, hello.form.id, EDITOR, { now: NOW })
    expect(mine.messages.map((m) => m.id)).toEqual([kestrel])
    const theirs = await helloOverview(sdb, hello.form.id, 'mail:usr_testother', { now: NOW })
    expect(theirs.messages.map((m) => m.id)).toEqual([otter, kestrel])
  })

  it('audits each look at the list, naming the form', async () => {
    const hello = await helloForm()
    const sdb = await sealedDb(env.DB)
    await helloOverview(sdb, hello.form.id, EDITOR, { now: NOW })
    await helloOverview(sdb, hello.form.id, EDITOR, { now: NOW, show: 'all' })
    expect(await auditCount(hello.form.id)).toBe(2)
  })

  it(`stops at ${HELLO_PAGE} messages and says there are more`, async () => {
    const hello = await helloForm()
    const stmts = Array.from({ length: HELLO_PAGE + 1 }, (_, i) =>
      env.DB.prepare(
        `INSERT INTO forms_responses (id, submission_id, form_id, version_id, locale, stage,
                                      received_at, delete_after)
         VALUES (?, ?, ?, ?, 'en-GB', 'received', ?, ?)`,
      ).bind(
        crypto.randomUUID(),
        crypto.randomUUID(),
        hello.form.id,
        hello.version.id,
        NOW - i,
        NOW + DAY,
      ),
    )
    await env.DB.batch(stmts)
    const overview = await helloOverview(await sealedDb(env.DB), hello.form.id, EDITOR, {
      now: NOW,
    })
    expect(overview.messages).toHaveLength(HELLO_PAGE)
    expect(overview.more).toBe(true)
    expect(overview.waiting).toBe(HELLO_PAGE + 1)
    // With no answers stored, a row shows no name or message rather than failing.
    expect(overview.messages[0]).toMatchObject({ callName: null, preview: null })
  })
})

describe('the all-time replied count (migration 0029)', () => {
  const repliedCount = async (formId: string) =>
    (await env.DB.prepare(`SELECT replied_count AS n FROM forms_forms WHERE id = ?`)
      .bind(formId)
      .first<{ n: number }>())!.n

  it('goes up once per message, on its first reply, and outlives the message', async () => {
    const hello = await helloForm()
    const otter = await send(hello, 'Sample Otter', 'One.', NOW)
    const badger = await send(hello, 'Test Badger', 'Two.', NOW)
    expect(await repliedCount(hello.form.id)).toBe(0)

    await recordEvent(env.DB, hello.version, otter, 'replied', EDITOR, NOW + 10)
    await recordEvent(env.DB, hello.version, otter, 'replied', EDITOR, NOW + 20)
    expect(await repliedCount(hello.form.id)).toBe(1)
    await recordEvent(env.DB, hello.version, badger, 'replied', EDITOR, NOW + 30)
    expect(await repliedCount(hello.form.id)).toBe(2)

    // Deleting by hand, or by the daily job, leaves the count as it was.
    expect(await deleteResponse(env.DB, hello.form.id, otter, EDITOR)).toBeTruthy()
    await deleteExpiredRows(env.DB, addMonths(NOW + 30, 12) + 1)
    expect(await repliedCount(hello.form.id)).toBe(2)
    const sdb = await sealedDb(env.DB)
    expect(
      await helloOverview(sdb, hello.form.id, EDITOR, { now: addMonths(NOW + 30, 12) + 1 }),
    ).toMatchObject({ kept: 0, repliedTotal: 2 })
  })

  it('does not count a reply to a message that is not there', async () => {
    const hello = await helloForm()
    expect(
      await recordEvent(env.DB, hello.version, crypto.randomUUID(), 'replied', EDITOR, NOW),
    ).toBe('not_found')
    expect(await repliedCount(hello.form.id)).toBe(0)
  })
})
