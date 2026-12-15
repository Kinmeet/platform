-- Migration number: 0013
-- ADR-0011 phase 3d: reviewing responses with scores or a vote (#173).
--
-- `forms_review_rounds`: one row each time a response arrives in a stage that asks for review,
-- closed when it leaves that stage. Released when somebody who may decide shows the reviewers the
-- result; after that no review changes.
--
-- `forms_reviews`: one reviewer's review in a round, or their declared conflict of interest. Kinmeet
-- has no list of people, so a row is written when a reviewer hands in a review or declares a
-- conflict, not when the round opens. `reviewer` is the actor id (`mail:<subject>`), never an
-- address; `reviewer_name` is the name they go by, so the result can say who said what where the
-- stage allows it. A comment is the reviewer's own words about the response.
--
-- Both are personal data about the response and go with it: the deletion job, deleting a response
-- now and passing it to safeguarding each delete them first (ON DELETE CASCADE is a backstop), so
-- they never outlive its deletion date.
--
-- The three new audit actions name the response, never a reviewer or what they wrote. SQLite cannot
-- change a CHECK in place, so `audit_log` is rebuilt as in 0010 and 0012, keeping every entry.
-- It also allows `withdraw_form_version` (against the form), which the roles change (#254) adds
-- in its own rebuild, so the two give the same table in either order.

CREATE TABLE forms_review_rounds (
  id TEXT PRIMARY KEY NOT NULL,
  response_id TEXT NOT NULL REFERENCES forms_responses (id) ON DELETE CASCADE,
  stage TEXT NOT NULL CHECK (length(stage) BETWEEN 1 AND 64),
  opened_at INTEGER NOT NULL,
  released_at INTEGER CHECK (released_at IS NULL OR released_at >= opened_at),
  released_by TEXT CHECK (released_by IS NULL OR length(released_by) BETWEEN 1 AND 128),
  closed_at INTEGER CHECK (closed_at IS NULL OR closed_at >= opened_at),
  CHECK ((released_at IS NULL) = (released_by IS NULL))
) STRICT;

-- At most one open round per response.
CREATE UNIQUE INDEX forms_review_rounds_open ON forms_review_rounds (response_id)
WHERE closed_at IS NULL;
CREATE INDEX forms_review_rounds_response ON forms_review_rounds (response_id, opened_at);

CREATE TABLE forms_reviews (
  id TEXT PRIMARY KEY NOT NULL,
  round_id TEXT NOT NULL REFERENCES forms_review_rounds (id) ON DELETE CASCADE,
  response_id TEXT NOT NULL REFERENCES forms_responses (id) ON DELETE CASCADE,
  reviewer TEXT NOT NULL CHECK (length(reviewer) BETWEEN 1 AND 128),
  reviewer_name TEXT NOT NULL CHECK (length(reviewer_name) BETWEEN 1 AND 200),
  status TEXT NOT NULL CHECK (status IN ('submitted', 'conflicted')),
  vote TEXT CHECK (vote IS NULL OR vote IN ('for', 'against', 'abstain')),
  -- Scores, as JSON: criterion id to a whole number.
  scores TEXT CHECK (scores IS NULL OR (json_valid(scores) AND length(scores) <= 4096)),
  comment TEXT CHECK (comment IS NULL OR length(comment) BETWEEN 1 AND 2000),
  at INTEGER NOT NULL,
  -- A declared conflict keeps nothing the reviewer wrote.
  CHECK (status = 'submitted' OR (vote IS NULL AND scores IS NULL AND comment IS NULL)),
  CHECK (status = 'conflicted' OR (vote IS NULL) <> (scores IS NULL)),
  UNIQUE (round_id, reviewer)
) STRICT;

CREATE INDEX forms_reviews_response ON forms_reviews (response_id, reviewer);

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
      'withdraw_form_version'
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
