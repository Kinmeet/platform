import { applyD1Migrations, env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'

// Migration 0023 (#230) rebuilds `audit_log` to take the people admin actions. A rebuild copies
// every entry, so it must allow every action any earlier migration allowed, or the copy fails
// and later audit inserts break. Tested on STEP_DB with one row of each action stored before
// 0023 runs. Made-up ids only.
const db = () => env.STEP_DB
const NOW = 1_800_000_000
const LATER = NOW + 365 * 24 * 60 * 60

/** Every action allowed before 0023, with a table it may name (0013's list). */
const before: Record<string, string> = {
  mark_replied: 'forms_responses',
  mark_outcome_told: 'forms_responses',
  view_hello_messages: 'hello_messages',
  view_applications: 'applications',
  view_form_submissions: 'forms_forms',
  pass_to_safeguarding: 'safeguarding_items',
  open_safeguarding_item: 'safeguarding_items',
  create_form: 'forms_forms',
  publish_form_version: 'forms_forms',
  open_form: 'forms_forms',
  close_form: 'forms_forms',
  request_second_approval: 'forms_forms',
  approve_form_version: 'forms_forms',
  view_form_responses: 'forms_forms',
  view_form_response: 'forms_responses',
  move_form_response: 'forms_responses',
  delete_form_response: 'forms_responses',
  export_form_responses: 'forms_forms',
  review_form_response: 'forms_responses',
  declare_review_conflict: 'forms_responses',
  release_form_reviews: 'forms_responses',
  withdraw_form_version: 'forms_forms',
}

/** Actions 0023 adds: its own, and those of the open 0021 (#233) and 0022 (#234). */
const added: Record<string, string> = {
  register_oidc_client: 'oidc_clients',
  rotate_oidc_client_secret: 'oidc_clients',
  remove_oidc_client: 'oidc_clients',
  view_people: 'people',
  view_person: 'people',
  invite_person: 'people',
  suspend_person: 'people',
  reinstate_person: 'people',
  close_person: 'people',
  issue_enrolment_link: 'people',
  grant_role: 'role_assignments',
  end_role: 'role_assignments',
  create_group: 'groups',
  view_group: 'groups',
  set_group_member: 'group_members',
  remove_group_member: 'group_members',
  view_directory: 'people',
}

const listViews = new Set([
  'view_hello_messages',
  'view_applications',
  'view_people',
  'view_directory',
])

async function migrate(through: boolean) {
  await applyD1Migrations(
    db(),
    // Up to 0023 itself: 0024 moves the rules out of the CHECK (audit-actions-0024.test.ts).
    env.TEST_DB_MIGRATIONS.filter((m) => m.name.slice(0, 4) < (through ? '0024' : '0023')),
  )
}

function entry(action: string, table: string) {
  return db()
    .prepare(
      `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
       VALUES (?, ?, 'mail:test-actor', ?, ?, ?, ?)`,
    )
    .bind(crypto.randomUUID(), NOW, action, table, listViews.has(action) ? null : 'test-id', LATER)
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

describe('migration 0023: audit_log', () => {
  it('keeps one entry of every earlier action, and then takes every new one', async () => {
    await migrate(false)
    await db().batch(Object.entries(before).map(([action, table]) => entry(action, table)))
    await migrate(true)

    const kept = await db()
      .prepare('SELECT action FROM audit_log ORDER BY action')
      .all<{ action: string }>()
    expect(kept.results.map((row) => row.action)).toEqual(Object.keys(before).sort())

    await db().batch(Object.entries(added).map(([action, table]) => entry(action, table)))
    const count = await db().prepare('SELECT count(*) AS n FROM audit_log').first<{ n: number }>()
    expect(count?.n).toBe(Object.keys(before).length + Object.keys(added).length)
  })

  it('still refuses an unknown action, a wrong table and a list view naming a row', async () => {
    await migrate(true)
    await expect(entry('make_tea', 'people').run()).rejects.toThrow(/CHECK/)
    await expect(entry('grant_role', 'people').run()).rejects.toThrow(/CHECK/)
    await expect(
      db()
        .prepare(
          `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
           VALUES ('x-1', ?, 'mail:test-actor', 'view_people', 'people', 'test-id', ?)`,
        )
        .bind(NOW, LATER)
        .run(),
    ).rejects.toThrow(/CHECK/)
  })

  it('stays append-only', async () => {
    await migrate(true)
    await entry('view_person', 'people').run()
    await expect(
      db().prepare(`UPDATE audit_log SET actor = 'mail:someone-else'`).run(),
    ).rejects.toThrow(/append_only/)
    await expect(db().prepare('DELETE FROM audit_log').run()).rejects.toThrow(/append_only/)
  })
})
