-- Migration number: 0021
-- Registered apps for the platform's sign-in provider (#233, ADR-0016 "The provider").
--
-- 1. Which people may sign in to each app. Plan 08 keeps the fork's "apps with per-app roles";
--    here that is an allow-list on the client instead of a second roles table, because roles
--    already live in `role_assignments`. `allowed_roles` holds P4 role ids and `allowed_groups`
--    holds `groups.id` values, both as JSON arrays. Someone may use the app if both lists are
--    empty, or if they hold one of the roles (in any group) or are in one of the groups (or a
--    group nested inside it). Neither column holds personal data. Existing clients get empty
--    lists, so nothing that works today stops working.
--
-- 2. Registering an app, replacing its secret and removing it are audited, against
--    `oidc_clients` with the client's row id. Each is a change to who can be signed in where.
--    SQLite cannot change a CHECK in place, so `audit_log` is rebuilt as 0013 did: create the
--    new table, copy every entry unchanged, drop, rename, then recreate its indexes and
--    append-only triggers. Every old action name stays valid, so every existing entry is kept.
--
--    Other open PRs rebuild `audit_log` too (the people admin, #342, and the directory, #334
--    in 0022), and Wrangler applies whichever migration has not run yet, in any merge order.
--    So the CHECK here is the union of every action those PRs add, with the same table rules
--    as 0022: whichever of 0021 and 0022 runs last, no action is dropped.

ALTER TABLE oidc_clients ADD COLUMN allowed_roles TEXT NOT NULL DEFAULT '[]' CHECK (
  json_valid(allowed_roles) AND json_type(allowed_roles) = 'array' AND length(allowed_roles) <= 1024
);

ALTER TABLE oidc_clients ADD COLUMN allowed_groups TEXT NOT NULL DEFAULT '[]' CHECK (
  json_valid(allowed_groups) AND json_type(allowed_groups) = 'array' AND length(allowed_groups) <= 4096
);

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
