-- Audit actions as rows, not a CHECK (SRV-14, #228, ADR-0019).
--
-- Until now the list of audit actions, and the table each may name, lived in a CHECK on
-- audit_log. SQLite can't change a CHECK, so every new action copied, dropped and renamed the
-- whole append-only log. This is the last such rebuild: the rules move into `audit_actions`, one
-- row per action and target table, and a trigger refuses any entry that isn't one of them. A new
-- action is now an INSERT INTO audit_actions in a migration. The log itself is unchanged: same
-- columns, same rows, same append-only triggers and indexes.
--
-- The rows are exactly what 0023's CHECK allowed: 0013's forms and safeguarding actions, the
-- registered apps (0021), the directory (0022) and the people admin (0023). `needs_target` keeps
-- the old rule that only the list views (hello messages, applications, people, directory) name
-- no row.

CREATE TABLE audit_actions (
  action TEXT NOT NULL,
  target_table TEXT NOT NULL,
  needs_target INTEGER NOT NULL CHECK (needs_target IN (0, 1)),
  PRIMARY KEY (action, target_table),
  CONSTRAINT audit_actions_action CHECK (
    length(action) BETWEEN 1 AND 64 AND action NOT GLOB '*[^a-z_]*'
  ),
  CONSTRAINT audit_actions_target_table CHECK (
    length(target_table) BETWEEN 1 AND 64 AND target_table NOT GLOB '*[^a-z_]*'
  )
) STRICT, WITHOUT ROWID;

INSERT INTO audit_actions (action, target_table, needs_target) VALUES
  ('mark_replied', 'hello_messages', 1),
  ('mark_replied', 'form_submissions', 1),
  ('mark_replied', 'forms_responses', 1),
  ('mark_outcome_told', 'applications', 1),
  ('mark_outcome_told', 'form_submissions', 1),
  ('mark_outcome_told', 'forms_responses', 1),
  ('view_hello_messages', 'hello_messages', 0),
  ('view_applications', 'applications', 0),
  ('view_form_submissions', 'forms', 1),
  ('view_form_submissions', 'forms_forms', 1),
  ('create_form', 'forms', 1),
  ('create_form', 'forms_forms', 1),
  ('publish_form_version', 'forms', 1),
  ('publish_form_version', 'forms_forms', 1),
  ('open_form', 'forms', 1),
  ('open_form', 'forms_forms', 1),
  ('close_form', 'forms', 1),
  ('close_form', 'forms_forms', 1),
  ('request_second_approval', 'forms_forms', 1),
  ('approve_form_version', 'forms_forms', 1),
  ('view_form_responses', 'forms_forms', 1),
  ('export_form_responses', 'forms_forms', 1),
  ('withdraw_form_version', 'forms_forms', 1),
  ('view_form_response', 'forms_responses', 1),
  ('move_form_response', 'forms_responses', 1),
  ('delete_form_response', 'forms_responses', 1),
  ('review_form_response', 'forms_responses', 1),
  ('declare_review_conflict', 'forms_responses', 1),
  ('release_form_reviews', 'forms_responses', 1),
  ('pass_to_safeguarding', 'safeguarding_items', 1),
  ('open_safeguarding_item', 'safeguarding_items', 1),
  ('register_oidc_client', 'oidc_clients', 1),
  ('rotate_oidc_client_secret', 'oidc_clients', 1),
  ('remove_oidc_client', 'oidc_clients', 1),
  ('view_people', 'people', 0),
  ('view_directory', 'people', 0),
  ('view_person', 'people', 1),
  ('invite_person', 'people', 1),
  ('suspend_person', 'people', 1),
  ('reinstate_person', 'people', 1),
  ('close_person', 'people', 1),
  ('issue_enrolment_link', 'people', 1),
  ('grant_role', 'role_assignments', 1),
  ('end_role', 'role_assignments', 1),
  ('create_group', 'groups', 1),
  ('view_group', 'groups', 1),
  ('set_group_member', 'group_members', 1),
  ('remove_group_member', 'group_members', 1);

-- The rules are part of the record of what may be logged: no change or removal once released.
CREATE TRIGGER audit_actions_no_update BEFORE UPDATE ON audit_actions
BEGIN
  SELECT RAISE(ABORT, 'audit_actions_append_only');
END;

CREATE TRIGGER audit_actions_no_delete BEFORE DELETE ON audit_actions
BEGIN
  SELECT RAISE(ABORT, 'audit_actions_append_only');
END;

CREATE TABLE audit_log_new (
  id TEXT PRIMARY KEY NOT NULL,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL CHECK (length(actor) BETWEEN 1 AND 128),
  action TEXT NOT NULL CHECK (length(action) BETWEEN 1 AND 64),
  target_table TEXT NOT NULL CHECK (length(target_table) BETWEEN 1 AND 64),
  target_id TEXT,
  delete_after INTEGER NOT NULL CHECK (delete_after > at)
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

CREATE TRIGGER audit_log_known_action BEFORE INSERT ON audit_log
WHEN NOT EXISTS (
  SELECT 1 FROM audit_actions
  WHERE action = NEW.action AND target_table = NEW.target_table
    AND needs_target = (NEW.target_id IS NOT NULL)
)
BEGIN
  SELECT RAISE(ABORT, 'audit_action_unknown');
END;
