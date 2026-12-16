import { applyD1Migrations, env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'

// Migration 0024 (SRV-14, #228, ADR-0019) moves the audit action rules out of audit_log's CHECK
// into audit_actions, so a new action is an INSERT, not a rebuild of the log. Tested on STEP_DB, so
// entries written before 0024 can be checked after it. Made-up data only.
const db = () => env.STEP_DB
const NOW = 1_800_000_000
const LATER = NOW + 60

async function migrate(before: boolean, upTo?: string) {
  await applyD1Migrations(
    db(),
    env.TEST_DB_MIGRATIONS.filter((m) =>
      before ? m.name < '0024' : upTo === undefined || m.name.slice(0, 4) <= upTo,
    ),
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

/** Every action and table 0023's CHECK allowed, and whether it names a row: what 0024 seeds. */
const allowedBy0023: [action: string, table: string, needsTarget: 0 | 1][] = [
  ['mark_replied', 'hello_messages', 1],
  ['mark_replied', 'form_submissions', 1],
  ['mark_replied', 'forms_responses', 1],
  ['mark_outcome_told', 'applications', 1],
  ['mark_outcome_told', 'form_submissions', 1],
  ['mark_outcome_told', 'forms_responses', 1],
  ['view_hello_messages', 'hello_messages', 0],
  ['view_applications', 'applications', 0],
  ['view_form_submissions', 'forms', 1],
  ['view_form_submissions', 'forms_forms', 1],
  ['create_form', 'forms', 1],
  ['create_form', 'forms_forms', 1],
  ['publish_form_version', 'forms', 1],
  ['publish_form_version', 'forms_forms', 1],
  ['open_form', 'forms', 1],
  ['open_form', 'forms_forms', 1],
  ['close_form', 'forms', 1],
  ['close_form', 'forms_forms', 1],
  ['request_second_approval', 'forms_forms', 1],
  ['approve_form_version', 'forms_forms', 1],
  ['view_form_responses', 'forms_forms', 1],
  ['export_form_responses', 'forms_forms', 1],
  ['withdraw_form_version', 'forms_forms', 1],
  ['view_form_response', 'forms_responses', 1],
  ['move_form_response', 'forms_responses', 1],
  ['delete_form_response', 'forms_responses', 1],
  ['review_form_response', 'forms_responses', 1],
  ['declare_review_conflict', 'forms_responses', 1],
  ['release_form_reviews', 'forms_responses', 1],
  ['pass_to_safeguarding', 'safeguarding_items', 1],
  ['open_safeguarding_item', 'safeguarding_items', 1],
  ['register_oidc_client', 'oidc_clients', 1],
  ['rotate_oidc_client_secret', 'oidc_clients', 1],
  ['remove_oidc_client', 'oidc_clients', 1],
  ['view_people', 'people', 0],
  ['view_directory', 'people', 0],
  ['view_person', 'people', 1],
  ['invite_person', 'people', 1],
  ['suspend_person', 'people', 1],
  ['reinstate_person', 'people', 1],
  ['close_person', 'people', 1],
  ['issue_enrolment_link', 'people', 1],
  ['grant_role', 'role_assignments', 1],
  ['end_role', 'role_assignments', 1],
  ['create_group', 'groups', 1],
  ['view_group', 'groups', 1],
  ['set_group_member', 'group_members', 1],
  ['remove_group_member', 'group_members', 1],
]

// Rebuilds of audit_log made before 0024. Any other migration that rebuilds it would put an action
// CHECK back (or drop the audit_actions trigger) on a database that has already run 0024, because
// Wrangler applies every unapplied file whatever its number.
const HISTORICAL_REBUILDS = [
  '0003',
  '0004',
  '0005',
  '0008',
  '0010',
  '0012',
  '0013',
  '0021',
  '0022',
  '0023',
  '0024',
]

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

  it('seeds exactly the actions 0023 allowed, and keeps an entry of each written before it', async () => {
    await migrate(true)
    for (const [action, table, needsTarget] of allowedBy0023)
      await entry(action, table, needsTarget ? 'made-up-target' : null)
    // Only up to 0024 itself: later migrations add their own actions (0026: set_form_window).
    await migrate(false, '0024')
    const { results } = await db()
      .prepare(`SELECT action, target_table, needs_target FROM audit_actions`)
      .all<{ action: string; target_table: string; needs_target: number }>()
    const seeded = results.map((r) => `${r.action} ${r.target_table} ${r.needs_target}`).sort()
    expect(seeded).toEqual(allowedBy0023.map(([a, t, n]) => `${a} ${t} ${n}`).sort())
    const count = await db().prepare('SELECT count(*) AS n FROM audit_log').first<{ n: number }>()
    expect(count?.n).toBe(allowedBy0023.length)
    for (const [action, table, needsTarget] of allowedBy0023)
      await entry(action, table, needsTarget ? 'made-up-target' : null)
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

describe('later migrations', () => {
  it('never rebuild audit_log again: a new action is an INSERT INTO audit_actions', () => {
    const rebuilds = env.TEST_DB_MIGRATIONS.filter((m) =>
      m.queries.some((q) =>
        /audit_log_new|DROP\s+TABLE\s+(IF\s+EXISTS\s+)?"?audit_log"?\b/i.test(q),
      ),
    ).map((m) => m.name.slice(0, 4))
    expect(rebuilds.filter((n) => !HISTORICAL_REBUILDS.includes(n))).toEqual([])
  })
})
