import { applyD1Migrations, env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'

// Migration 0024 (SRV-14, #228, ADR-0019) moves the audit action rules out of audit_log's CHECK
// into audit_actions, so a new action is an INSERT, not a rebuild of the log. Tested on STEP_DB, so
// entries written before 0024 can be checked after it. Made-up data only.
const db = () => env.STEP_DB
const NOW = 1_800_000_000
const LATER = NOW + 60

async function migrate(before: boolean) {
  await applyD1Migrations(
    db(),
    env.TEST_DB_MIGRATIONS.filter((m) => (before ? m.name < '0024' : true)),
  )
}

beforeEach(async () => {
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

const entry = (action: string, table: string, target: string | null, id = crypto.randomUUID()) =>
  db()
    .prepare(
      `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
       VALUES (?, ?, 'mail:usr_testauditor', ?, ?, ?, ?)`,
    )
    .bind(id, NOW, action, table, target, LATER)
    .run()

describe('audit actions as rows (0024)', () => {
  it('keeps every entry written before it, unchanged', async () => {
    await migrate(true)
    const kept = ['00000000-0000-4000-8000-000000002401', '00000000-0000-4000-8000-000000002402']
    await entry('view_hello_messages', 'hello_messages', null, kept[0])
    await entry('release_form_reviews', 'forms_responses', 'made-up-response', kept[1])
    await migrate(false)
    const { results } = await db()
      .prepare(`SELECT id, action, target_table, target_id FROM audit_log ORDER BY id`)
      .all()
    expect(results).toEqual([
      {
        id: kept[0],
        action: 'view_hello_messages',
        target_table: 'hello_messages',
        target_id: null,
      },
      {
        id: kept[1],
        action: 'release_form_reviews',
        target_table: 'forms_responses',
        target_id: 'made-up-response',
      },
    ])
  })

  it('takes an entry the rules allow, and refuses any other', async () => {
    await migrate(false)
    await entry('move_form_response', 'forms_responses', 'made-up-response')
    await entry('view_applications', 'applications', null)
    // Unknown action, wrong table for the action, a row named where none may be, none where one must.
    await expect(entry('made_up_action', 'forms_responses', 'x')).rejects.toThrow(
      /audit_action_unknown/,
    )
    await expect(entry('move_form_response', 'forms_forms', 'x')).rejects.toThrow(
      /audit_action_unknown/,
    )
    await expect(entry('view_applications', 'applications', 'x')).rejects.toThrow(
      /audit_action_unknown/,
    )
    await expect(entry('move_form_response', 'forms_responses', null)).rejects.toThrow(
      /audit_action_unknown/,
    )
  })

  it('takes a new action once a migration adds its row, with no rebuild', async () => {
    await migrate(false)
    await expect(entry('made_up_new_action', 'forms_forms', 'x')).rejects.toThrow(
      /audit_action_unknown/,
    )
    await db()
      .prepare(
        `INSERT INTO audit_actions (action, target_table, needs_target)
         VALUES ('made_up_new_action', 'forms_forms', 1)`,
      )
      .run()
    await entry('made_up_new_action', 'forms_forms', 'x')
  })

  it('keeps the rules and the log append-only', async () => {
    await migrate(false)
    await expect(
      db().prepare(`UPDATE audit_actions SET needs_target = 0 WHERE action = 'open_form'`).run(),
    ).rejects.toThrow(/audit_actions_append_only/)
    await expect(
      db().prepare(`DELETE FROM audit_actions WHERE action = 'open_form'`).run(),
    ).rejects.toThrow(/audit_actions_append_only/)
    await entry('open_form', 'forms_forms', 'x', 'made-up-entry')
    await expect(
      db().prepare(`UPDATE audit_log SET actor = 'someone' WHERE id = 'made-up-entry'`).run(),
    ).rejects.toThrow(/audit_log_append_only/)
    await expect(
      db().prepare(`DELETE FROM audit_log WHERE id = 'made-up-entry'`).run(),
    ).rejects.toThrow(/audit_log_append_only/)
  })
})

describe('the live schema', () => {
  it('has no action rules in audit_log, so a later rebuild that puts them back fails here', async () => {
    const row = await env.DB.prepare(
      `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'audit_log'`,
    ).first<{ sql: string }>()
    expect(row?.sql).not.toMatch(/action\s+IN|action\s*=\s*'/i)
    const trigger = await env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'audit_log_known_action'`,
    ).first()
    expect(trigger).not.toBeNull()
  })
})
