-- Migration number: 0023
-- People admin (#230 part 2, ADR-0016 "Who may do what"): inviting, suspending, reinstating and
-- closing people, granting and ending roles, issuing passkey enrolment links, and creating
-- groups and changing their members are each audited by opaque id, never a name or address.
-- Opening the list of people is audited without a row; opening one person, or one group's
-- members, names its id.
--
-- The actions of the other open migrations are included too, so this list is a superset
-- whichever merges first: the OpenID Connect client actions from 0021 (#233) and
-- `view_directory` from 0022 (#234).
--
-- #228 will move these rules out of the CHECK so new actions need no rebuild. Until then,
-- `audit_log` is rebuilt as in 0013, starting from its list (form reviews): create the new table, copy every entry unchanged, drop,
-- rename, then recreate its indexes and append-only triggers. The old action names stay valid,
-- so every existing entry is kept as it was.

CREATE TABLE audit_log_new (
  id TEXT PRIMARY KEY NOT NULL,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL CHECK (length(actor) BETWEEN 1 AND 128),
  action TEXT NOT NULL CHECK (
    action IN (
      'mark_replied',
      'mark_outcome_told',
      'view_hello_messages',
      'view_applications',
      'view_form_submissions',
      'pass_to_safeguarding',
      'open_safeguarding_item',
      'create_form',
      'publish_form_version',
      'open_form',
      'close_form',
      'request_second_approval',
      'approve_form_version',
      'view_form_responses',
      'view_form_response',
      'move_form_response',
      'delete_form_response',
      'export_form_responses',
      'review_form_response',
      'declare_review_conflict',
      'release_form_reviews',
      'withdraw_form_version',
      'register_oidc_client',
      'rotate_oidc_client_secret',
      'remove_oidc_client',
      'view_people',
      'view_person',
      'invite_person',
      'suspend_person',
      'reinstate_person',
      'close_person',
      'issue_enrolment_link',
      'grant_role',
      'end_role',
      'create_group',
      'view_group',
      'set_group_member',
      'remove_group_member',
      'view_directory'
    )
  ),
  target_table TEXT NOT NULL CHECK (
    (action = 'mark_replied' AND target_table IN ('hello_messages', 'form_submissions', 'forms_responses'))
    OR (
      action = 'mark_outcome_told'
      AND target_table IN ('applications', 'form_submissions', 'forms_responses')
    )
    OR (action = 'view_hello_messages' AND target_table = 'hello_messages')
    OR (action = 'view_applications' AND target_table = 'applications')
    OR (
      action IN ('view_form_submissions', 'create_form', 'publish_form_version', 'open_form', 'close_form')
      AND target_table IN ('forms', 'forms_forms')
    )
    OR (
      action IN (
        'request_second_approval',
        'approve_form_version',
        'view_form_responses',
        'export_form_responses',
        'withdraw_form_version'
      )
      AND target_table = 'forms_forms'
    )
    OR (
      action IN (
        'view_form_response',
        'move_form_response',
        'delete_form_response',
        'review_form_response',
        'declare_review_conflict',
        'release_form_reviews'
      )
      AND target_table = 'forms_responses'
    )
    OR (
      action IN ('pass_to_safeguarding', 'open_safeguarding_item')
      AND target_table = 'safeguarding_items'
    )
    OR (
      action IN ('register_oidc_client', 'rotate_oidc_client_secret', 'remove_oidc_client')
      AND target_table = 'oidc_clients'
    )
    OR (
      action IN (
        'view_people',
        'view_person',
        'invite_person',
        'suspend_person',
        'reinstate_person',
        'close_person',
        'issue_enrolment_link',
        'view_directory'
      )
      AND target_table = 'people'
    )
    OR (action IN ('grant_role', 'end_role') AND target_table = 'role_assignments')
    OR (action IN ('create_group', 'view_group') AND target_table = 'groups')
    OR (
      action IN ('set_group_member', 'remove_group_member') AND target_table = 'group_members'
    )
  ),
  target_id TEXT,
  delete_after INTEGER NOT NULL CHECK (delete_after > at),
  CHECK (
    (action IN ('view_hello_messages', 'view_applications', 'view_people', 'view_directory'))
    = (target_id IS NULL)
  )
) STRICT;

INSERT INTO audit_log_new (id, at, actor, action, target_table, target_id, delete_after)
SELECT id, at, actor, action, target_table, target_id, delete_after FROM audit_log;

DROP TABLE audit_log;
ALTER TABLE audit_log_new RENAME TO audit_log;

CREATE INDEX audit_log_at ON audit_log (at);
CREATE INDEX audit_log_delete_after ON audit_log (delete_after);

CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log_append_only');
END;

CREATE TRIGGER audit_log_no_early_delete BEFORE DELETE ON audit_log
WHEN OLD.delete_after > unixepoch()
BEGIN
  SELECT RAISE(ABORT, 'audit_log_append_only');
END;

-- F3 and F4 (#230): granting an organiser, group safeguarding contact or officer role (secretary,
-- treasurer, trustee, chair) is a reserved matter for the board. Until board decisions are recorded
-- on the platform (plan 11.2), the grant carries a short reference to the approval, required by the
-- route for those roles (shared/auth/board-approval.ts). It is part of the
-- assignment's history and is deleted with the person.
ALTER TABLE role_assignments ADD COLUMN approval_ref TEXT CHECK (
  approval_ref IS NULL OR length(approval_ref) BETWEEN 3 AND 120
);
