import { env } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'

// Migration 0021 rebuilds `audit_log` to add the registered-app actions (#233). Each rebuild
// must carry every action an earlier one allowed, or that action's audit entries are refused
// from then on (as 0013's review actions would have been). After every migration, one entry of
// each action, against its own table, is accepted, and an unknown action is still refused: since
// 0024 by the `audit_actions` trigger rather than the CHECK.
const AT = 1_800_000_000
const actions: [action: string, table: string, listView?: boolean][] = [
  ['mark_replied', 'forms_responses'],
  ['mark_outcome_told', 'forms_responses'],
  ['view_hello_messages', 'hello_messages', true],
  ['view_applications', 'applications', true],
  ['view_form_submissions', 'forms_forms'],
  ['pass_to_safeguarding', 'safeguarding_items'],
  ['open_safeguarding_item', 'safeguarding_items'],
  ['create_form', 'forms_forms'],
  ['publish_form_version', 'forms_forms'],
  ['open_form', 'forms_forms'],
  ['close_form', 'forms_forms'],
  ['request_second_approval', 'forms_forms'],
  ['approve_form_version', 'forms_forms'],
  ['view_form_responses', 'forms_forms'],
  ['export_form_responses', 'forms_forms'],
  ['withdraw_form_version', 'forms_forms'],
  ['view_form_response', 'forms_responses'],
  ['move_form_response', 'forms_responses'],
  ['delete_form_response', 'forms_responses'],
  ['review_form_response', 'forms_responses'],
  ['declare_review_conflict', 'forms_responses'],
  ['release_form_reviews', 'forms_responses'],
  ['register_oidc_client', 'oidc_clients'],
  ['rotate_oidc_client_secret', 'oidc_clients'],
  ['remove_oidc_client', 'oidc_clients'],
  // The people admin (#342) and the directory (#334), which rebuild audit_log in their own
  // migrations: 0021 carries their actions too, so the order the migrations run in can't
  // drop any of them.
  ['view_people', 'people', true],
  ['view_person', 'people'],
  ['invite_person', 'people'],
  ['suspend_person', 'people'],
  ['reinstate_person', 'people'],
  ['close_person', 'people'],
  ['issue_enrolment_link', 'people'],
  ['view_directory', 'people', true],
  ['grant_role', 'role_assignments'],
  ['end_role', 'role_assignments'],
  ['create_group', 'groups'],
  ['view_group', 'groups'],
  ['set_group_member', 'group_members'],
  ['remove_group_member', 'group_members'],
]

function insert(action: string, table: string, targetId: string | null) {
  return env.DB.prepare(
    `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
     VALUES (?, ?, 'person:test-actor', ?, ?, ?, ?)`,
  ).bind(crypto.randomUUID(), AT, action, table, targetId, AT + 1)
}

describe('audit_log after migration 0021', () => {
  for (const [action, table, listView] of actions) {
    it(`accepts ${action} against ${table}`, async () => {
      await expect(
        insert(action, table, listView ? null : 'test-target').run(),
      ).resolves.toBeTruthy()
    })
  }

  it('still refuses an unknown action, an action against another table, and a list view naming a row', async () => {
    await expect(insert('not_an_action', 'oidc_clients', 'x').run()).rejects.toThrow(
      /audit_action_unknown/,
    )
    await expect(insert('register_oidc_client', 'forms_forms', 'x').run()).rejects.toThrow(
      /audit_action_unknown/,
    )
    await expect(insert('grant_role', 'people', 'x').run()).rejects.toThrow(/audit_action_unknown/)
    await expect(insert('view_directory', 'people', 'x').run()).rejects.toThrow(
      /audit_action_unknown/,
    )
  })
})
