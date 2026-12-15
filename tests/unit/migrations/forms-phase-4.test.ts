import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import pagesMigration from '../../../migrations/db/0011_forms_phase_4_pages.sql?raw'
import { problemsOf } from '../../../server/forms/store'
import { parseDefinition } from '../../../shared/forms/engine'
import { sayHello, sayHelloSettings } from '../../../shared/forms/seeds/say-hello'
import {
  trusteeApplication,
  trusteeApplicationSettings,
} from '../../../shared/forms/seeds/trustee-application'

// ADR-0011 phase 4 (#173): say hello and the trustee application on the fuller engine, and the
// copy of every answer the old engine stored. Made-up test data only.
const HELLO = '16965810-dfdb-40b3-a137-a9cc2e79392b'
const TRUSTEE = '2568c14e-88bd-44c0-b3e2-ca7655c72fc4'
const RECEIVED = 1_793_000_000
const DAY = 24 * 60 * 60

/**
 * Runs a migration file's statements as they are, without its comments. Statements end at a `;`
 * outside a quoted string, as Wrangler splits them: the stored forms' own words hold semicolons.
 */
async function run(sql: string) {
  const text = sql
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
  const statements: string[] = []
  let current = ''
  let quoted = false
  for (const char of text) {
    if (char === "'") quoted = !quoted
    if (char === ';' && !quoted) {
      statements.push(current.trim())
      current = ''
    } else current += char
  }
  if (current.trim()) statements.push(current.trim())
  await env.DB.batch(statements.filter(Boolean).map((s) => env.DB.prepare(s)))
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
  await env.DB.prepare(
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
  const { results } = await env.DB.prepare(
    `SELECT field_id, data_class, value FROM forms_answers WHERE response_id = ?`,
  )
    .bind(id)
    .all<{ field_id: string; data_class: string; value: string }>()
  return Object.fromEntries(
    results.map((r) => [r.field_id, { cls: r.data_class, value: JSON.parse(r.value) }]),
  )
}

const responsesCount = async () =>
  (await env.DB.prepare(`SELECT count(*) AS n FROM forms_responses WHERE form_id IN (?, ?)`)
    .bind(HELLO, TRUSTEE)
    .first<{ n: number }>())!.n

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare(
      'DELETE FROM forms_answers WHERE response_id IN (SELECT id FROM form_submissions)',
    ),
    env.DB.prepare('DELETE FROM forms_responses WHERE id IN (SELECT id FROM form_submissions)'),
    env.DB.prepare('DELETE FROM form_submissions'),
  ])
})

describe('the two forms on the fuller engine', () => {
  it.each([
    [HELLO, 'hello', sayHello, sayHelloSettings],
    [TRUSTEE, 'trustee', trusteeApplication, trusteeApplicationSettings],
  ] as const)('keeps %s as %s, word for word as its seed', async (id, slug, def, settings) => {
    const form = await env.DB.prepare(
      `SELECT slug, status, live_version, created_by FROM forms_forms WHERE id = ?`,
    )
      .bind(id)
      .first()
    expect(form).toEqual({ slug, status: 'open', live_version: 1, created_by: 'migration' })
    const version = await env.DB.prepare(
      `SELECT state, number, definition, settings FROM forms_versions WHERE form_id = ?`,
    )
      .bind(id)
      .first<{ state: string; number: number; definition: string; settings: string }>()
    expect(version).toMatchObject({ state: 'published', number: 1 })
    expect(JSON.parse(version!.definition)).toEqual(def)
    expect(JSON.parse(version!.settings)).toEqual(settings)
  })

  it.each([
    ['say hello', sayHello, sayHelloSettings],
    ['the trustee application', trusteeApplication, trusteeApplicationSettings],
  ] as const)('%s passes every check a publish makes', (_name, def, settings) => {
    // As the store reads it back on every use, so a stored form that fails can't be answered.
    expect(parseDefinition(def)).toMatchObject({ ok: true })
    const problems = problemsOf(def, settings)
    expect(problems.policy).toEqual([])
    expect(problems.engine.filter((p) => p.level === 'error')).toEqual([])
    expect(problems.publishable).toBe(true)
  })
})

describe('copying the old answers', () => {
  const helloRow: OldRow = {
    id: '00000000-0000-4000-8000-00000000a001',
    form: HELLO,
    answers: { message: 'A made-up message; with a semicolon.' },
    replied: RECEIVED + DAY,
  }
  const trusteeRow: OldRow = {
    id: '00000000-0000-4000-8000-00000000a002',
    form: TRUSTEE,
    version: 2,
    answers: {
      over_18: 'yes',
      connection_to_founders: 'friend_or_acquaintance',
      trustee_rules_confirmed: 'yes',
      why_trustee: 'A made-up reason.',
      experience: '',
    },
    told: RECEIVED + 2 * DAY,
  }

  it('keeps every id and date, and moves each answer to its new question', async () => {
    await oldSubmission(helloRow)
    await oldSubmission(trusteeRow)
    await run(pagesMigration)

    const { results } = await env.DB.prepare(
      `SELECT id, submission_id, form_id, locale, address, stage, received_at, decided_at,
              replied_at, outcome_told_at, delete_after
       FROM forms_responses WHERE id IN (?, ?) ORDER BY id`,
    )
      .bind(helloRow.id, trusteeRow.id)
      .all()
    const kept = {
      locale: 'en-GB',
      address: 'test.applicant@example.org',
      stage: 'received',
      received_at: RECEIVED,
      delete_after: RECEIVED + 365 * DAY,
    }
    expect(results).toEqual([
      {
        ...kept,
        id: helloRow.id,
        submission_id: 'a0000000-0000-4000-8000-00000000a001',
        form_id: HELLO,
        decided_at: null,
        replied_at: RECEIVED + DAY,
        outcome_told_at: null,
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
    ])

    expect(await answersOf(helloRow.id)).toEqual({
      call_name: { cls: 'personal', value: 'Test Applicant' },
      message: { cls: 'free-text', value: 'A made-up message; with a semicolon.' },
    })
    // The empty optional answer is left out, as the new engine stores it.
    expect(await answersOf(trusteeRow.id)).toEqual({
      call_name: { cls: 'personal', value: 'Test Applicant' },
      over_18: { cls: 'internal', value: true },
      connection: { cls: 'internal', value: 'friend' },
      rules: { cls: 'internal', value: true },
      why: { cls: 'free-text', value: 'A made-up reason.' },
    })
  })

  it('counts the copied responses against each form', async () => {
    await oldSubmission(helloRow)
    await run(pagesMigration)
    const counts = await env.DB.prepare(
      `SELECT id, response_count FROM forms_forms WHERE id IN (?, ?) ORDER BY id`,
    )
      .bind(HELLO, TRUSTEE)
      .all()
    expect(counts.results).toEqual([
      { id: HELLO, response_count: 1 },
      { id: TRUSTEE, response_count: 0 },
    ])
  })

  it('can run again without changing or doubling anything', async () => {
    await oldSubmission(helloRow)
    await oldSubmission(trusteeRow)
    await run(pagesMigration)
    const before = await answersOf(trusteeRow.id)
    await run(pagesMigration)
    expect(await responsesCount()).toBe(2)
    expect(await answersOf(trusteeRow.id)).toEqual(before)
  })

  it.each([
    ['an answer it does not know', { ...helloRow, answers: { message: 'Hi', extra: 'x' } }],
    [
      'a choice it does not know',
      { ...trusteeRow, answers: { connection_to_founders: 'someone_else' } },
    ],
    ['a form it does not move', { ...helloRow, form: '28649eb2-a1cb-46b3-8919-a0e372e039e4' }],
  ])('stops, copying nothing, at %s', async (_name, row) => {
    await env.DB.prepare(
      `INSERT INTO form_versions (form_id, version, purpose, definition, text, published_at, published_by)
       SELECT ?, 1, 'trustee_application', definition, text, published_at, published_by
       FROM form_versions WHERE form_id = ? AND version = 1 ON CONFLICT DO NOTHING`,
    )
      .bind(row.form, TRUSTEE)
      .run()
    await oldSubmission(helloRow.id === row.id ? { ...row, id: helloRow.id } : row)
    await expect(run(pagesMigration)).rejects.toThrow(/CHECK constraint failed/)
    expect(await responsesCount()).toBe(0)
  })
})
