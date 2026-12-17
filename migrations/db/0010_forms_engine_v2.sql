-- The fuller forms engine's tables (ADR-0011 phase 2, #173).
--
-- They sit beside the ADR-0010 tables (`forms`, `form_versions`,
-- `form_submissions`), which stay until phase 4 removes them, so nothing
-- that runs today changes. Every table here is prefixed `forms_`.
--
-- `forms_forms`: one row per form. Its slug is its public address and its
-- Turnstile action. Opening and closing, the dates and the cap are here, so
-- they change without a new version.
--
-- `forms_versions`: what a form asks and under what rules. One draft per
-- form, edited in place with a revision number so two admins can't silently
-- overwrite each other; asking to publish freezes it as `pending` when a
-- second person must approve (shared/forms/policy.ts), and publishing gives
-- it a number. A published version never changes again, except to become
-- `superseded`. `settings` holds the purpose, readers, retention, audience
-- and languages, checked against shared/privacy/purposes.ts on publish and
-- on every read. Holds admin-written text only.
--
-- `forms_responses` and `forms_answers`: one row per response, and one per
-- answer with the data class its question had, so retention, erasure and
-- access can work per answer. No IP address, user agent or Turnstile token.
-- Every response gets its deletion date when it is stored; the deletion job
-- removes it and its answers and moves together.
--
-- `forms_moves`: each move a response takes through its form's stages, with
-- who made it and the reason a decision needs.
--
-- The audit log gains the new actions, each naming its form or response. It
-- is rebuilt as in 0008, every entry kept exactly as it was.

CREATE TABLE forms_forms (
  id TEXT PRIMARY KEY NOT NULL,
  slug TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (
    length(slug) BETWEEN 1 AND 32 AND slug NOT GLOB '*[^a-z0-9-]*'
  ),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'open', 'closed')),
  -- The number of the version people answer; NULL until the first publish.
  live_version INTEGER CHECK (live_version IS NULL OR live_version >= 1),
  opens_at INTEGER,
  closes_at INTEGER CHECK (closes_at IS NULL OR opens_at IS NULL OR closes_at > opens_at),
  response_cap INTEGER CHECK (response_cap IS NULL OR response_cap >= 1),
  response_count INTEGER NOT NULL DEFAULT 0 CHECK (
    response_count >= 0 AND (response_cap IS NULL OR response_count <= response_cap)
  ),
  created_at INTEGER NOT NULL,
  -- The signed-in actor's id, never a name or address.
  created_by TEXT NOT NULL CHECK (length(created_by) BETWEEN 1 AND 128),
  CHECK (status = 'draft' OR live_version IS NOT NULL)
) STRICT;

CREATE TABLE forms_versions (
  id TEXT PRIMARY KEY NOT NULL,
  form_id TEXT NOT NULL REFERENCES forms_forms (id),
  state TEXT NOT NULL CHECK (state IN ('draft', 'pending', 'published', 'superseded')),
  number INTEGER CHECK (number IS NULL OR number >= 1),
  definition TEXT NOT NULL CHECK (
    json_valid(definition) AND json_type(definition) = 'object' AND length(definition) <= 262144
  ),
  settings TEXT NOT NULL CHECK (
    json_valid(settings) AND json_type(settings) = 'object' AND length(settings) <= 4096
  ),
  edit_revision INTEGER NOT NULL DEFAULT 1 CHECK (edit_revision >= 1),
  edited_at INTEGER NOT NULL,
  edited_by TEXT NOT NULL CHECK (length(edited_by) BETWEEN 1 AND 128),
  -- Who asked to publish, and who approved, when a second person was needed.
  requested_by TEXT CHECK (requested_by IS NULL OR length(requested_by) BETWEEN 1 AND 128),
  approved_by TEXT CHECK (approved_by IS NULL OR length(approved_by) BETWEEN 1 AND 128),
  published_at INTEGER,
  published_by TEXT CHECK (published_by IS NULL OR length(published_by) BETWEEN 1 AND 128),
  CHECK ((state IN ('published', 'superseded')) = (number IS NOT NULL)),
  CHECK ((state IN ('published', 'superseded')) = (published_at IS NOT NULL)),
  CHECK (state <> 'pending' OR requested_by IS NOT NULL),
  CHECK (approved_by IS NULL OR approved_by <> requested_by)
) STRICT;

-- One draft or pending version per form, and each number once.
CREATE UNIQUE INDEX forms_versions_one_working ON forms_versions (form_id)
  WHERE state IN ('draft', 'pending');
CREATE UNIQUE INDEX forms_versions_number ON forms_versions (form_id, number)
  WHERE number IS NOT NULL;

-- A published version never changes, except that its state becomes superseded by the next:
-- every other column is compared, so nothing else can change in the same statement.
CREATE TRIGGER forms_versions_published_fixed BEFORE UPDATE ON forms_versions
WHEN OLD.state IN ('published', 'superseded')
  AND NOT (
    OLD.state = 'published' AND NEW.state = 'superseded'
    AND NEW.id IS OLD.id AND NEW.form_id IS OLD.form_id
    AND NEW.definition IS OLD.definition AND NEW.settings IS OLD.settings
    AND NEW.number IS OLD.number AND NEW.edit_revision IS OLD.edit_revision
    AND NEW.edited_at IS OLD.edited_at AND NEW.edited_by IS OLD.edited_by
    AND NEW.requested_by IS OLD.requested_by AND NEW.approved_by IS OLD.approved_by
    AND NEW.published_at IS OLD.published_at AND NEW.published_by IS OLD.published_by
  )
BEGIN
  SELECT RAISE(ABORT, 'forms_versions_published');
END;

CREATE TRIGGER forms_versions_published_kept BEFORE DELETE ON forms_versions
WHEN OLD.state IN ('published', 'superseded')
BEGIN
  SELECT RAISE(ABORT, 'forms_versions_published');
END;

CREATE TABLE forms_responses (
  id TEXT PRIMARY KEY NOT NULL,
  -- The browser's id for this sending, so a repeat stores nothing new.
  submission_id TEXT NOT NULL UNIQUE CHECK (length(submission_id) = 36),
  form_id TEXT NOT NULL REFERENCES forms_forms (id),
  version_id TEXT NOT NULL REFERENCES forms_versions (id),
  -- The language it was answered in.
  locale TEXT NOT NULL CHECK (locale IN ('en-GB', 'cy')),
  -- The address to reply to, from the respondent item; NULL when none was asked.
  address TEXT CHECK (address IS NULL OR length(address) BETWEEN 3 AND 254),
  stage TEXT NOT NULL CHECK (length(stage) BETWEEN 1 AND 64),
  received_at INTEGER NOT NULL,
  decided_at INTEGER CHECK (decided_at IS NULL OR decided_at >= received_at),
  -- The P3 events that restart the keeping time, for the purposes that count from them:
  -- the last reply sent, and when the outcome of a decision was told.
  replied_at INTEGER CHECK (replied_at IS NULL OR replied_at >= received_at),
  outcome_told_at INTEGER CHECK (
    outcome_told_at IS NULL OR (decided_at IS NOT NULL AND outcome_told_at >= decided_at)
  ),
  delete_after INTEGER NOT NULL CHECK (delete_after > received_at)
) STRICT;

CREATE INDEX forms_responses_delete_after ON forms_responses (delete_after);
CREATE INDEX forms_responses_form_received ON forms_responses (form_id, received_at);

CREATE TABLE forms_answers (
  response_id TEXT NOT NULL REFERENCES forms_responses (id) ON DELETE CASCADE,
  -- The question id; a repeating group's answer is stored under the group's id.
  field_id TEXT NOT NULL CHECK (length(field_id) BETWEEN 1 AND 128),
  data_class TEXT NOT NULL CHECK (
    data_class IN ('public', 'internal', 'personal', 'free-text', 'special')
  ),
  value TEXT NOT NULL CHECK (json_valid(value) AND length(value) <= 65536),
  PRIMARY KEY (response_id, field_id)
) STRICT;

CREATE TABLE forms_moves (
  id TEXT PRIMARY KEY NOT NULL,
  response_id TEXT NOT NULL REFERENCES forms_responses (id) ON DELETE CASCADE,
  transition TEXT NOT NULL CHECK (length(transition) BETWEEN 1 AND 64),
  from_stage TEXT NOT NULL,
  to_stage TEXT NOT NULL,
  -- A decision's reason, for the record. Deleted with the response.
  reason TEXT CHECK (reason IS NULL OR length(reason) BETWEEN 1 AND 2000),
  actor TEXT NOT NULL CHECK (length(actor) BETWEEN 1 AND 128),
  at INTEGER NOT NULL
) STRICT;

CREATE INDEX forms_moves_response ON forms_moves (response_id, at);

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
      'delete_form_response'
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
      action IN ('request_second_approval', 'approve_form_version', 'view_form_responses')
      AND target_table = 'forms_forms'
    )
    OR (
      action IN ('view_form_response', 'move_form_response', 'delete_form_response')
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
