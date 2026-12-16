import { env } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'

// Plan 15.1 (SRV-14, #228): every table that holds personal data has a way out. Either it has the
// column the deletion job deletes by, or it belongs to a row that does and goes with it (a
// cascading foreign key, which the job also deletes explicitly). A new table fails this test until
// someone says which kind it is, so personal data can't be added without a retention rule.

/** Personal data with its own deletion column, which the daily job deletes by. */
const OWN_DATE: Record<string, string> = {
  audit_log: 'delete_after',
  email_log: 'delete_after',
  email_sign_in_links: 'delete_after',
  forms_responses: 'delete_after',
  // Also cascades with its response, and the job deletes it with the response (#396).
  mail_messages: 'delete_after',
  people: 'delete_after',
  sessions: 'expires_at',
  enrolment_links: 'expires_at',
  webauthn_ceremonies: 'expires_at',
  oidc_authorization_codes: 'expires_at',
  oidc_refresh_tokens: 'expires_at',
}

/** Personal data that goes with the row it belongs to: table, its column, the parent table. */
const WITH_PARENT: Record<string, [column: string, parent: string]> = {
  forms_answers: ['response_id', 'forms_responses'],
  forms_moves: ['response_id', 'forms_responses'],
  forms_review_rounds: ['response_id', 'forms_responses'],
  forms_reviews: ['response_id', 'forms_responses'],
  passkeys: ['person_id', 'people'],
  role_assignments: ['person_id', 'people'],
  group_members: ['person_id', 'people'],
}

/**
 * No personal data, beyond the id of the staff member who made or changed a row. How long those
 * staff ids are kept on forms, versions and groups is a P3 question for area 5, asked on #228;
 * until it is answered they stay as long as the row does. `forms_version_editors` (#254) holds
 * only the staff ids of a draft's editors, and publishing the version deletes its rows. A draft
 * that is never published keeps them as long as the version does, pending the same question.
 */
const STAFF_IDS_ONLY = [
  'forms_forms',
  'forms_version_editors',
  'forms_versions',
  'groups',
  'group_subgroups',
  'oidc_clients',
]

/** No personal data at all. */
const NONE = ['audit_actions', 'oidc_signing_keys', 'volunteer_roles']

/**
 * Kept by the safeguarding rules (area 2), never by the deletion job: the safeguarding data rule
 * forbids the job from touching it. Only ciphertext and dates are stored.
 */
const SAFEGUARDING = ['safeguarding_items', 'safeguarding_notes', 'safeguarding_status']

async function tables(): Promise<string[]> {
  const { results } = await env.DB.prepare(
    `SELECT name FROM sqlite_master WHERE type = 'table'
     AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'`,
  ).all<{ name: string }>()
  return results.map((r) => r.name).sort()
}

describe('every table has a retention rule (plan 15.1)', () => {
  it('says which kind each table is, so a new one must be decided', async () => {
    const known = [
      ...Object.keys(OWN_DATE),
      ...Object.keys(WITH_PARENT),
      ...STAFF_IDS_ONLY,
      ...NONE,
      ...SAFEGUARDING,
    ].sort()
    expect(new Set(known).size).toBe(known.length)
    expect(await tables()).toEqual(known)
  })

  for (const [table, column] of Object.entries(OWN_DATE))
    it(`${table} has its deletion column, ${column}, set on every row`, async () => {
      // PRAGMA functions take no bound table name; the names come from this file.
      const info = await env.DB.prepare(
        `SELECT "notnull" FROM pragma_table_info('${table}') WHERE name = ?`,
      )
        .bind(column)
        .first<{ notnull: number }>()
      expect(info?.notnull).toBe(1)
    })

  for (const [table, [column, parent]] of Object.entries(WITH_PARENT))
    it(`${table} goes with its ${parent} row`, async () => {
      const { results } = await env.DB.prepare(
        `SELECT "table" AS parent, "from" AS col, on_delete FROM pragma_foreign_key_list('${table}')`,
      ).all<{ parent: string; col: string; on_delete: string }>()
      expect(results).toContainEqual({ parent, col: column, on_delete: 'CASCADE' })
      expect(Object.keys(OWN_DATE)).toContain(parent)
    })
})
