-- Migration number: 0014
-- Second approval that means something (#165, M0 audit SRV-03 and SRV-11).
--
-- `forms_version_editors`: everyone who saved any revision of a draft, one row per person and
-- version, written in the same batch as the save (and as the blank draft a new form starts with).
-- `approve` refuses anyone listed here, not only the latest saver in `forms_versions.edited_by`,
-- so someone holding two roles cannot have a colleague make a small save and then approve their
-- own change.
--
-- Retention: the rows are needed only while their version is a draft or pending, for that one
-- check. Publishing a version deletes its rows in the same batch (`publishStatements` in
-- server/forms/store.ts), so the table never holds anyone for a published or superseded version;
-- `approved_by` and `published_by` on `forms_versions` already say who was accountable. A row also
-- goes with its version (`ON DELETE CASCADE`). The ids are staff ids (`mail:<subject>` or
-- `person:<id>`), never a name or address; `approve` checks every id the approver signs in as.
--
-- Existing drafts and pending versions start with their latest saver, the only one on record.
--
-- The audit log gains `withdraw_form_version`, naming the form, for taking a pending version
-- back to draft: that clears who asked for it, so it is recorded with who did it. SQLite cannot
-- change a CHECK in place, so `audit_log` is rebuilt exactly as in 0012 and 0013: create the new
-- table, copy every entry unchanged, drop, rename, then recreate its indexes and append-only
-- triggers. The old action names stay valid, so every existing entry is kept as it was.
--
-- This runs after 0013 (#196, reviewing responses), so its CHECK keeps the three actions 0013
-- adds (`review_form_response`, `declare_review_conflict`, `release_form_reviews`) as well.
-- Staging already has 0015 and 0017 to 0019, so it applies 0013 and 0014 after them. None of
-- those touch `audit_log` or the forms tables, so the order makes no difference to the schema.

CREATE TABLE forms_version_editors (
  version_id TEXT NOT NULL REFERENCES forms_versions (id) ON DELETE CASCADE,
  actor TEXT NOT NULL CHECK (length(actor) BETWEEN 1 AND 128),
  PRIMARY KEY (version_id, actor)
) STRICT, WITHOUT ROWID;

INSERT INTO forms_version_editors (version_id, actor)
SELECT id, edited_by FROM forms_versions WHERE state IN ('draft', 'pending');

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
      'withdraw_form_version',
      'view_form_responses',
      'view_form_response',
      'move_form_response',
      'delete_form_response',
      'export_form_responses',
      'review_form_response',
      'declare_review_conflict',
      'release_form_reviews'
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
        'withdraw_form_version',
        'view_form_responses',
        'export_form_responses'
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
  ),
  target_id TEXT,
  delete_after INTEGER NOT NULL CHECK (delete_after > at),
  CHECK ((action IN ('view_hello_messages', 'view_applications')) = (target_id IS NULL))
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
