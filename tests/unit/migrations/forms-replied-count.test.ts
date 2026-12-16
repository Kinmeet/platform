import { applyD1Migrations, env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'

// Migration 0030 (#397): `forms_forms.replied_count` starts at the number of each form's kept
// responses that already have a reply. Run on STEP_DB, which takes the migrations one at a time,
// so the rows are there before 0030 runs (Theo, #397). Made-up test data only.
const db = () => env.STEP_DB
const AT = 1_793_000_000
const REPLIED = '00000000-0000-4000-8000-0000000030f1'
const QUIET = '00000000-0000-4000-8000-0000000030f2'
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
  // An empty STEP_DB for each test, newest table first so foreign keys don't refuse a drop.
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

describe('migration 0030', () => {
  it('counts the replies each form already has, and nothing else', async () => {
    await migrate('0030')
    const form = (id: string, slug: string) =>
      db()
        .prepare(
          `INSERT INTO forms_forms (id, slug, created_at, created_by)
           VALUES (?, ?, ?, 'mail:usr_testcreator')`,
        )
        .bind(id, slug, AT)
    const version = (formId: string) =>
      db()
        .prepare(
          `INSERT INTO forms_versions (id, form_id, state, definition, settings, edited_at, edited_by)
           VALUES (?, ?, 'draft', ?, ?, ?, 'mail:usr_testeditor')`,
        )
        .bind(`${formId.slice(0, -2)}e${formId.at(-1)}`, formId, BLANK, SETTINGS, AT)
    const response = (n: number, formId: string, repliedAt: number | null) =>
      db()
        .prepare(
          `INSERT INTO forms_responses
             (id, submission_id, form_id, version_id, locale, stage, received_at, delete_after,
              replied_at)
           VALUES (?, ?, ?, ?, 'en-GB', 'new', ?, ?, ?)`,
        )
        .bind(
          `00000000-0000-4000-8000-00000000300${n}`,
          `00000000-0000-4000-8000-00000000310${n}`,
          formId,
          `${formId.slice(0, -2)}e${formId.at(-1)}`,
          AT,
          AT + 1000,
          repliedAt,
        )
    await db().batch([
      form(REPLIED, 'sample-replied'),
      form(QUIET, 'sample-quiet'),
      version(REPLIED),
      version(QUIET),
      response(1, REPLIED, AT + 10),
      response(2, REPLIED, AT + 20),
      response(3, REPLIED, null),
      response(4, QUIET, null),
    ])
    await migrate('0030', true)
    const { results } = await db()
      .prepare(`SELECT id, replied_count FROM forms_forms WHERE id IN (?, ?) ORDER BY id`)
      .bind(REPLIED, QUIET)
      .all()
    expect(results).toEqual([
      { id: REPLIED, replied_count: 2 },
      { id: QUIET, replied_count: 0 },
    ])
  })
})
