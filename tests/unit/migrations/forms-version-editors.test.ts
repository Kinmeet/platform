import { applyD1Migrations, env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'

// Migration 0014 (#165): `forms_version_editors` starts with the latest saver of every draft and
// pending version, and the `audit_log` rebuild keeps every entry exactly and keeps the log
// append-only. Run on STEP_DB, which takes the migrations one at a time, so rows written before
// 0014 are there when it runs. Made-up test data only.
const db = () => env.STEP_DB
const AT = 1_793_000_000
const FORM = '00000000-0000-4000-8000-0000000014f0'
const DRAFT = '00000000-0000-4000-8000-0000000014d1'
const PENDING = '00000000-0000-4000-8000-0000000014d2'
const PUBLISHED = '00000000-0000-4000-8000-0000000014d3'
const BLANK = JSON.stringify({ format: 1, pages: [{ id: 'page-1', title: 'Page 1', items: [] }] })
const SETTINGS = JSON.stringify({ purpose: 'say_hello', readers: ['central_team'] })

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

beforeEach(async () => {
  // An empty STEP_DB for each test, whatever the last one left. Newest first, so a table goes
  // before the tables its foreign keys name.
  const { results } = await db()
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY rowid DESC`)
    .all<{ name: string }>()
  const drop = results
    .map((r) => r.name)
    .filter((n) => !n.startsWith('_cf_') && !n.startsWith('sqlite_'))
  if (drop.length)
    await db().batch([
      db().prepare('PRAGMA defer_foreign_keys = on'),
      ...drop.map((n) => db().prepare(`DROP TABLE "${n}"`)),
    ])
})

const auditRows = [
  ['a0000000-0000-4000-8000-000000000001', 'create_form', 'forms_forms', FORM],
  ['a0000000-0000-4000-8000-000000000002', 'request_second_approval', 'forms_forms', FORM],
  ['a0000000-0000-4000-8000-000000000003', 'view_hello_messages', 'hello_messages', null],
  ['a0000000-0000-4000-8000-000000000004', 'move_form_response', 'forms_responses', 'r-1'],
] as const

async function seedBefore0014() {
  await migrate('0014')
  const version = (id: string, state: string, extra: Record<string, unknown>) => {
    const row: Record<string, unknown> = {
      id,
      form_id: FORM,
      state,
      definition: BLANK,
      settings: SETTINGS,
      edit_revision: 3,
      edited_at: AT,
      edited_by: `mail:usr_test${state}`,
      ...extra,
    }
    const columns = Object.keys(row)
    return db()
      .prepare(
        `INSERT INTO forms_versions (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
      )
      .bind(...Object.values(row))
  }
  await db().batch([
    db()
      .prepare(
        `INSERT INTO forms_forms (id, slug, status, live_version, created_at, created_by)
         VALUES (?, 'sample-editors', 'open', 1, ?, 'mail:usr_testcreator')`,
      )
      .bind(FORM, AT),
    version(PUBLISHED, 'published', {
      number: 1,
      published_at: AT,
      published_by: 'mail:usr_testp',
    }),
    version(PENDING, 'pending', { requested_by: 'mail:usr_testasker' }),
    ...auditRows.map(([id, action, table, target]) =>
      db()
        .prepare(
          `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
           VALUES (?, ?, 'mail:usr_testauditor', ?, ?, ?, ?)`,
        )
        .bind(id, AT, action, table, target, AT + 1000),
    ),
  ])
  // A second form for the draft, since a form has one working version at most.
  await db().batch([
    db()
      .prepare(
        `INSERT INTO forms_forms (id, slug, created_at, created_by)
         VALUES ('00000000-0000-4000-8000-0000000014f1', 'sample-draft', ?, 'mail:usr_testcreator')`,
      )
      .bind(AT),
    db()
      .prepare(
        `INSERT INTO forms_versions (id, form_id, state, definition, settings, edited_at, edited_by)
         VALUES (?, '00000000-0000-4000-8000-0000000014f1', 'draft', ?, ?, ?, 'mail:usr_testdraft')`,
      )
      .bind(DRAFT, BLANK, SETTINGS, AT),
  ])
}

describe('migration 0014', () => {
  it('starts each draft and pending version with its latest saver, and nothing else', async () => {
    await seedBefore0014()
    await migrate('0014', true)
    const { results } = await db()
      .prepare(
        `SELECT version_id, actor FROM forms_version_editors
         WHERE version_id IN (?, ?, ?) ORDER BY version_id`,
      )
      .bind(DRAFT, PENDING, PUBLISHED)
      .all()
    expect(results).toEqual([
      { version_id: DRAFT, actor: 'mail:usr_testdraft' },
      { version_id: PENDING, actor: 'mail:usr_testpending' },
    ])
  })

  it('keeps every audit entry exactly, and takes the new action', async () => {
    await seedBefore0014()
    const before = await db()
      .prepare(`SELECT * FROM audit_log ORDER BY id`)
      .all<Record<string, unknown>>()
    expect(before.results.length).toBeGreaterThanOrEqual(auditRows.length)
    await migrate('0014', true)
    const after = await db()
      .prepare(`SELECT * FROM audit_log ORDER BY id`)
      .all<Record<string, unknown>>()
    expect(after.results).toEqual(before.results)
    await db()
      .prepare(
        `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
         VALUES ('a0000000-0000-4000-8000-000000000005', ?, 'mail:usr_testauditor',
                 'withdraw_form_version', 'forms_forms', ?, ?)`,
      )
      .bind(AT, FORM, AT + 1000)
      .run()
    await expect(
      db()
        .prepare(
          `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
           VALUES ('a0000000-0000-4000-8000-000000000006', ?, 'mail:usr_testauditor',
                   'withdraw_form_version', 'forms_responses', 'r-1', ?)`,
        )
        .bind(AT, AT + 1000)
        .run(),
    ).rejects.toThrow(/CHECK/)
  })
})

describe('audit_log after every migration', () => {
  beforeEach(() => migrate('9999', true))
  const now = () => Math.floor(Date.now() / 1000)
  const entry = (id: string, deleteAfter: number) =>
    db()
      .prepare(
        `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
         VALUES (?, ?, 'mail:usr_testauditor', 'create_form', 'forms_forms', ?, ?)`,
      )
      .bind(id, AT, FORM, deleteAfter)
      .run()

  it('refuses any change to an entry', async () => {
    await entry('b0000000-0000-4000-8000-000000000001', now() + 1000)
    await expect(
      db().prepare(`UPDATE audit_log SET actor = 'mail:usr_testother'`).run(),
    ).rejects.toThrow(/audit_log_append_only/)
  })

  it('refuses to delete a current entry, and deletes one past its date', async () => {
    await entry('b0000000-0000-4000-8000-000000000002', now() + 1000)
    await entry('b0000000-0000-4000-8000-000000000003', AT + 1)
    await expect(
      db().prepare(`DELETE FROM audit_log WHERE id = 'b0000000-0000-4000-8000-000000000002'`).run(),
    ).rejects.toThrow(/audit_log_append_only/)
    await db()
      .prepare(`DELETE FROM audit_log WHERE id = 'b0000000-0000-4000-8000-000000000003'`)
      .run()
    const { results } = await db().prepare(`SELECT id FROM audit_log`).all<{ id: string }>()
    expect(results.map((r) => r.id)).toEqual(['b0000000-0000-4000-8000-000000000002'])
  })
})
