import { env } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'

// Migration 0022 (#234) rebuilds `audit_log` to allow `view_directory`. Other open pull requests
// rebuild it too (0021 in #336, 0023 in #342), so 0022 lists their actions as well: whichever
// rebuild runs last must allow every action in use. This writes one entry for each action, with
// the table it must name and whether it names a row, so an action missing from the CHECK fails
// here. The log can't be emptied, so every entry has a fresh id. Made-up ids only.
const NOW = 1_800_000_000

/** Each action, the table it names, and whether it names a row (list views don't). */
const actions: [action: string, table: string, row: boolean][] = [
  ['mark_replied', 'forms_responses', true],
  ['mark_outcome_told', 'forms_responses', true],
  ['view_hello_messages', 'hello_messages', false],
  ['view_applications', 'applications', false],
  ['view_form_submissions', 'forms_forms', true],
  ['pass_to_safeguarding', 'safeguarding_items', true],
  ['open_safeguarding_item', 'safeguarding_items', true],
  ['create_form', 'forms_forms', true],
  ['publish_form_version', 'forms_forms', true],
  ['open_form', 'forms_forms', true],
  ['close_form', 'forms_forms', true],
  ['request_second_approval', 'forms_forms', true],
  ['approve_form_version', 'forms_forms', true],
  ['view_form_responses', 'forms_forms', true],
  ['export_form_responses', 'forms_forms', true],
  ['withdraw_form_version', 'forms_forms', true],
  ['view_form_response', 'forms_responses', true],
  ['move_form_response', 'forms_responses', true],
  ['delete_form_response', 'forms_responses', true],
  ['review_form_response', 'forms_responses', true],
  ['declare_review_conflict', 'forms_responses', true],
  ['release_form_reviews', 'forms_responses', true],
  // 0021 (#233, #336).
  ['register_oidc_client', 'oidc_clients', true],
  ['rotate_oidc_client_secret', 'oidc_clients', true],
  ['remove_oidc_client', 'oidc_clients', true],
  // 0023 (#230, #342).
  ['view_people', 'people', false],
  ['view_person', 'people', true],
  ['invite_person', 'people', true],
  ['suspend_person', 'people', true],
  ['reinstate_person', 'people', true],
  ['close_person', 'people', true],
  ['issue_enrolment_link', 'people', true],
  ['grant_role', 'role_assignments', true],
  ['end_role', 'role_assignments', true],
  ['create_group', 'groups', true],
  ['view_group', 'groups', true],
  ['set_group_member', 'group_members', true],
  ['remove_group_member', 'group_members', true],
  // 0022 (#234).
  ['view_directory', 'people', false],
]

function write(action: string, table: string, targetId: string | null) {
  return env.DB.prepare(
    `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
     VALUES (?, ?, 'mail:test-auditor', ?, ?, ?, ?)`,
  )
    .bind(crypto.randomUUID(), NOW, action, table, targetId, NOW + 1)
    .run()
}

describe('audit_log after 0022', () => {
  it.each(actions)('allows %s against %s', async (action, table, row) => {
    await expect(write(action, table, row ? crypto.randomUUID() : null)).resolves.toBeTruthy()
  })

  it('refuses an action it does not list', async () => {
    await expect(write('view_everything', 'people', null)).rejects.toThrow()
  })

  it('refuses view_directory naming a row, or another table', async () => {
    await expect(write('view_directory', 'people', crypto.randomUUID())).rejects.toThrow()
    await expect(write('view_directory', 'groups', null)).rejects.toThrow()
  })
})
