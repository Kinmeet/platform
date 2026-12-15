-- Migration number: 0022
-- The volunteer directory (#234). Each read of the directory is audited as `view_directory`
-- against `people`, with the reader's opaque id and no target row, before anything is read: it
-- shows every active person's roles, including who holds the safeguarding lead's role (Ezra,
-- #334). Like the other list views, the entry names no row, so the log never becomes a second
-- index of the directory.
--
-- SQLite cannot change a CHECK in place, so `audit_log` is rebuilt as in 0012 and 0013: create
-- the new table, copy every entry unchanged, drop, rename, then recreate its indexes and
-- append-only triggers. Every action name 0013 allows stays valid, so every existing entry is
-- kept as it was. The three app actions of 0021 (#233, open as #336, which rebuilds the table
-- too) are allowed here as well, so running this after 0021 keeps them. If this one is merged
-- first, 0021 must allow `view_directory` before it merges.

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
    OR (action = 'view_directory' AND target_table = 'people')
  ),
  target_id TEXT,
  delete_after INTEGER NOT NULL CHECK (delete_after > at),
  CHECK (
    (action IN ('view_hello_messages', 'view_applications', 'view_directory')) = (target_id IS NULL)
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
