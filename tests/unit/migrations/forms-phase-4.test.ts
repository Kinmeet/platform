import { applyD1Migrations, env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { handoverContent, readResponse } from '../../../server/forms/responses'
import { findForm, liveVersion, problemsOf } from '../../../server/forms/store'
import { handOverResponse } from '../../../server/safeguarding/handover'
import { storeFromEnv } from '../../../server/safeguarding/store'
import { deleteExpiredRows } from '../../../server/utils/db/deletion'
import { parseDefinition } from '../../../shared/forms/engine'
import {
  sayHelloSettingsV1,
  sayHelloV1,
  trusteeApplicationSettingsV1,
  trusteeApplicationV1,
} from './fixtures/forms-v1'
import { makeTestKey } from '../server/safeguarding/test-key'
import { sealedDb } from '../helpers/sealed-db'

// ADR-0011 phase 4 (#173): migration 0011 moves say hello and the trustee application onto the
// fuller engine, with every answer the old engine stored, and removes the old tables. The move
// is tested on STEP_DB, which takes the migrations one at a time, so old rows can be written,
// as the old engine wrote them, before it runs. Made-up test data only.
const HELLO = '16965810-dfdb-40b3-a137-a9cc2e79392b'
const TRUSTEE = '2568c14e-88bd-44c0-b3e2-ca7655c72fc4'
const RECEIVED = 1_793_000_000
const DAY = 24 * 60 * 60
const OLD_TABLES = [
  'applications',
  'form_drafts',
  'form_submissions',
  'form_versions',
  'forms',
  'hello_messages',
]

const db = () => env.STEP_DB

/** Applies every migration numbered before `number` (or up to and including it, with `through`). */
async function migrate(number: string, through = false) {
  await applyD1Migrations(
    db(),
    env.TEST_DB_MIGRATIONS.filter((m) => {
      const n = m.name.slice(0, 4)
      return through ? n <= number : n < number
    }),
  )
}

async function tables(): Promise<string[]> {
  const { results } = await db()
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`)
    .all<{ name: string }>()
  return results.map((r) => r.name)
}

interface OldRow {
  id: string
  form: string
  version?: number
  answers: Record<string, unknown>
  replied?: number
  told?: number
}

async function oldSubmission(row: OldRow) {
  await db()
    .prepare(
      `INSERT INTO form_submissions (id, submission_id, form_id, version, call_name, email, answers,
                                     received_at, replied_at, outcome_told_at, delete_after)
       VALUES (?, ?, ?, ?, 'Test Applicant', 'test.applicant@example.org', ?, ?, ?, ?, ?)`,
    )
    .bind(
      row.id,
      row.id.replace(/^0/, 'a'),
      row.form,
      row.version ?? 1,
      JSON.stringify(row.answers),
      RECEIVED,
      row.replied ?? null,
      row.told ?? null,
      RECEIVED + 365 * DAY,
    )
    .run()
}

async function answersOf(id: string): Promise<Record<string, { cls: string; value: unknown }>> {
  const { results } = await db()
    .prepare(`SELECT field_id, data_class, value FROM forms_answers WHERE response_id = ?`)
    .bind(id)
    .all<{ field_id: string; data_class: string; value: string }>()
  return Object.fromEntries(
    results.map((r) => [r.field_id, { cls: r.data_class, value: JSON.parse(r.value) }]),
  )
}

const responsesCount = async () =>
  (await db()
    .prepare(`SELECT count(*) AS n FROM forms_responses WHERE form_id IN (?, ?)`)
    .bind(HELLO, TRUSTEE)
    .first<{ n: number }>())!.n

const helloRow: OldRow = {
  id: '00000000-0000-4000-8000-00000000a001',
  form: HELLO,
  answers: { message: 'A made-up message; with a semicolon.' },
  replied: RECEIVED + DAY,
}
// As the old engine stored an application: the connection and the free-text answers only, since
// it never sent one that failed the two checks before them.
const trusteeRow: OldRow = {
  id: '00000000-0000-4000-8000-00000000a002',
  form: TRUSTEE,
  version: 2,
  answers: {
    connection_to_founders: 'friend_or_acquaintance',
    why_trustee: 'A made-up reason.',
    experience: '',
  },
  told: RECEIVED + 2 * DAY,
}
/** A message nobody has replied to yet, and an application whose outcome isn't told. */
const unansweredRow: OldRow = {
  id: '00000000-0000-4000-8000-00000000a003',
  form: HELLO,
  answers: { message: 'A made-up question.' },
}
const untoldRow: OldRow = {
  id: '00000000-0000-4000-8000-00000000a004',
  form: TRUSTEE,
  answers: { connection_to_founders: 'no', why_trustee: 'Another made-up reason.' },
}

beforeEach(async () => {
  // An empty STEP_DB for each test, whatever the last one left. Newest tables first, so a
  // table is never dropped while a later one still references it.
  const { results } = await db()
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY rowid DESC`)
    .all<{ name: string }>()
  const names = results.map((r) => r.name)
  const drop = names.filter((n) => !n.startsWith('_cf_') && !n.startsWith('sqlite_'))
  if (drop.length)
    await db().batch([
      db().prepare('PRAGMA defer_foreign_keys = on'),
      ...drop.map((n) => db().prepare(`DROP TABLE "${n}"`)),
    ])
})

describe('the two forms on the fuller engine', () => {
  // Version 1 as 0011 stored it. The seeds have since moved on to version 2 (0020, #312), so
  // this compares against the frozen copy of version 1 they were then.
  it.each([
    [HELLO, 'hello', sayHelloV1, sayHelloSettingsV1],
    [TRUSTEE, 'trustee', trusteeApplicationV1, trusteeApplicationSettingsV1],
  ] as const)('keeps %s as %s, word for word as its version 1', async (id, slug, def, settings) => {
    await migrate('0011', true)
    const form = await db()
      .prepare(`SELECT slug, status, live_version, created_by FROM forms_forms WHERE id = ?`)
      .bind(id)
      .first()
    expect(form).toEqual({ slug, status: 'open', live_version: 1, created_by: 'migration' })
    const version = await db()
      .prepare(`SELECT state, number, definition, settings FROM forms_versions WHERE form_id = ?`)
      .bind(id)
      .first<{ state: string; number: number; definition: string; settings: string }>()
    expect(version).toMatchObject({ state: 'published', number: 1 })
    expect(JSON.parse(version!.definition)).toEqual(def)
    expect(JSON.parse(version!.settings)).toEqual(settings)
  })

  it.each([
    ['say hello', sayHelloV1, sayHelloSettingsV1],
    ['the trustee application', trusteeApplicationV1, trusteeApplicationSettingsV1],
  ] as const)('%s passes every check a publish makes', (_name, def, settings) => {
    // As the store reads it back on every use, so a stored form that fails can't be answered.
    expect(parseDefinition(def)).toMatchObject({ ok: true })
    const problems = problemsOf(def, settings)
    expect(problems.policy).toEqual([])
    expect(problems.engine.filter((p) => p.level === 'error')).toEqual([])
    expect(problems.publishable).toBe(true)
  })

  it('has none of the old tables once every migration has run', async () => {
    const { results } = await env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE type IN ('table', 'trigger')`,
    ).all<{ name: string }>()
    const names = results.map((r) => r.name)
    for (const old of OLD_TABLES) expect(names).not.toContain(old)
    expect(names.filter((n) => /copy|form_versions_no/.test(n))).toEqual([])
    expect(names).toContain('email_log')
  })
})

describe('moving the old answers (0011)', () => {
  beforeEach(() => migrate('0011'))

  it('keeps every id and date, and moves each answer to its new question', async () => {
    for (const row of [helloRow, trusteeRow, unansweredRow, untoldRow]) await oldSubmission(row)
    await migrate('0011', true)

    const { results } = await db()
      .prepare(
        `SELECT id, submission_id, form_id, locale, address, stage, received_at, decided_at,
                replied_at, outcome_told_at, delete_after
         FROM forms_responses ORDER BY id`,
      )
      .all()
    const kept = {
      locale: 'en-GB',
      address: 'test.applicant@example.org',
      stage: 'received',
      received_at: RECEIVED,
      delete_after: RECEIVED + 365 * DAY,
    }
    const none = { decided_at: null, replied_at: null, outcome_told_at: null }
    expect(results).toEqual([
      {
        ...kept,
        ...none,
        id: helloRow.id,
        submission_id: 'a0000000-0000-4000-8000-00000000a001',
        form_id: HELLO,
        replied_at: RECEIVED + DAY,
      },
      {
        ...kept,
        id: trusteeRow.id,
        submission_id: 'a0000000-0000-4000-8000-00000000a002',
        form_id: TRUSTEE,
        // The old engine never recorded which outcome it told; the dates stay as they were.
        decided_at: RECEIVED + 2 * DAY,
        replied_at: null,
        outcome_told_at: RECEIVED + 2 * DAY,
      },
      {
        ...kept,
        ...none,
        id: unansweredRow.id,
        submission_id: 'a0000000-0000-4000-8000-00000000a003',
        form_id: HELLO,
      },
      {
        ...kept,
        ...none,
        id: untoldRow.id,
        submission_id: 'a0000000-0000-4000-8000-00000000a004',
        form_id: TRUSTEE,
      },
    ])

    expect(await answersOf(helloRow.id)).toEqual({
      call_name: { cls: 'personal', value: 'Test Applicant' },
      message: { cls: 'free-text', value: 'A made-up message; with a semicolon.' },
    })
    // The two checks it had to pass are recorded as answered; the empty optional answer is left
    // out, as the new engine stores it.
    expect(await answersOf(trusteeRow.id)).toEqual({
      call_name: { cls: 'personal', value: 'Test Applicant' },
      over_18: { cls: 'internal', value: true },
      connection: { cls: 'internal', value: 'friend' },
      rules: { cls: 'internal', value: true },
      why: { cls: 'free-text', value: 'A made-up reason.' },
    })
    expect(await answersOf(untoldRow.id)).toEqual({
      call_name: { cls: 'personal', value: 'Test Applicant' },
      over_18: { cls: 'internal', value: true },
      connection: { cls: 'internal', value: 'no' },
      rules: { cls: 'internal', value: true },
      why: { cls: 'free-text', value: 'Another made-up reason.' },
    })
  })

  it('keeps the answers to the two checks when a newer old row stored them', async () => {
    await oldSubmission({
      ...untoldRow,
      answers: { ...untoldRow.answers, over_18: 'yes', trustee_rules_confirmed: 'yes' },
    })
    await migrate('0011', true)
    expect(await answersOf(untoldRow.id)).toMatchObject({
      over_18: { value: true },
      rules: { value: true },
    })
  })

  it('leaves no copy behind: the old tables are gone', async () => {
    await oldSubmission(helloRow)
    await migrate('0011', true)
    const left = await tables()
    for (const old of OLD_TABLES) expect(left).not.toContain(old)
    expect(left).toEqual(expect.arrayContaining(['email_log', 'audit_log', 'forms_responses']))
  })

  it('keeps a closed form closed', async () => {
    await db().prepare(`UPDATE forms SET status = 'closed' WHERE id = ?`).bind(TRUSTEE).run()
    await migrate('0011', true)
    const form = await db()
      .prepare(`SELECT status FROM forms_forms WHERE id = ?`)
      .bind(TRUSTEE)
      .first()
    expect(form).toEqual({ status: 'closed' })
  })

  it('counts the moved responses against each form', async () => {
    await oldSubmission(helloRow)
    await migrate('0011', true)
    const counts = await db()
      .prepare(`SELECT id, response_count FROM forms_forms WHERE id IN (?, ?) ORDER BY id`)
      .bind(HELLO, TRUSTEE)
      .all()
    expect(counts.results).toEqual([
      { id: HELLO, response_count: 1 },
      { id: TRUSTEE, response_count: 0 },
    ])
  })

  it('deletes a moved response on its old deletion date, with its answers', async () => {
    await oldSubmission(unansweredRow)
    await migrate('0011', true)
    // Today's code runs on today's schema, so apply the later migrations too (0013 adds reviews).
    await migrate('9999', true)
    const due = RECEIVED + 365 * DAY
    expect((await deleteExpiredRows(db(), due - 1)).forms_responses).toBe(0)
    expect((await deleteExpiredRows(db(), due)).forms_responses).toBe(1)
    expect(await answersOf(unansweredRow.id)).toEqual({})
  })

  it('can pass a moved response to safeguarding', async () => {
    await oldSubmission(unansweredRow)
    await migrate('0011', true)
    // Today's code runs on today's schema: the later migrations too (0013 adds reviews).
    await migrate('9999', true)
    const form = (await findForm(db(), HELLO))!
    const version = (await liveVersion(db(), form))!
    const detail = (await readResponse(
      await sealedDb(db()),
      HELLO,
      unansweredRow.id,
      'test-actor',
      RECEIVED,
    ))!
    const content = handoverContent(form, version, detail)
    expect(content).toContain('A made-up question.')
    const store = (await storeFromEnv({ DB: db(), SAFEGUARDING_KEY: makeTestKey() }))!
    expect(
      await handOverResponse(
        db(),
        store,
        { id: detail.id, content, receivedAt: detail.receivedAt },
        { id: 'test-actor', name: 'Test Actor' },
        RECEIVED + DAY,
      ),
    ).toBe('handed_over')
    expect(await responsesCount()).toBe(0)
  })

  it.each([
    ['an answer it does not know', { ...helloRow, answers: { message: 'Hi', extra: 'x' } }],
    [
      'a choice it does not know',
      { ...trusteeRow, answers: { connection_to_founders: 'someone_else' } },
    ],
    ['an answer the old form never sent', { ...trusteeRow, answers: { over_18: 'no' } }],
    ['a form it does not move', { ...helloRow, form: '28649eb2-a1cb-46b3-8919-a0e372e039e4' }],
  ])('stops, changing nothing, at %s', async (_name, row) => {
    // The other role's form has no version yet; give it one, so its row can be stored.
    await db()
      .prepare(
        `INSERT INTO form_versions (form_id, version, purpose, definition, text, published_at, published_by)
         SELECT ?, 1, 'trustee_application', definition, text, published_at, published_by
         FROM form_versions WHERE form_id = ? AND version = 1 ON CONFLICT DO NOTHING`,
      )
      .bind(row.form, TRUSTEE)
      .run()
    await oldSubmission(row)
    await expect(migrate('0011', true)).rejects.toThrow(/CHECK constraint failed/)
    expect(await tables()).toEqual(expect.arrayContaining(OLD_TABLES))
    expect(await responsesCount()).toBe(0)
    expect(await db().prepare('SELECT count(*) AS n FROM forms_forms').first()).toEqual({ n: 0 })
  })

  it('stops, changing nothing, when the builder already made a form with the slug', async () => {
    await db()
      .prepare(
        `INSERT INTO forms_forms (id, slug, status, created_at, created_by)
         VALUES ('00000000-0000-4000-8000-00000000b001', 'trustee', 'draft', 1, 'test-editor')`,
      )
      .run()
    await oldSubmission(helloRow)
    await expect(migrate('0011', true)).rejects.toThrow(/UNIQUE constraint failed/)
    expect(await tables()).toEqual(expect.arrayContaining(OLD_TABLES))
    expect(await responsesCount()).toBe(0)
  })
})
