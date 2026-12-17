-- Migration number: 0016
-- Standard-tier encryption for the forms (plan 22, D-43, ADR-0015, #224).
--
-- From this migration the platform stores form answers, the reply address, a move's reason and a
-- review's comment and reviewer name only as sealed text (`e1.v<key version>.…`), encrypted in the
-- Worker with `DATA_KEY`. Ids, times, stages and deletion dates stay in clear.
--
-- SQL cannot encrypt, so rows stored before this migration stay in clear until the daily job seals
-- them (`resealForms`, the same run as the deletion job). This migration marks each of them with
-- `p0.` in front, so the code tells clear from sealed by that mark and never guesses from the
-- shape of the text (review of #238). Each CHECK below accepts a sealed value, or a marked value
-- in clear exactly as the old CHECK allowed it. The code writes new values sealed, with one
-- exception: unlinking a secret vote writes the placeholder reviewer name `p0.-` (no personal
-- data; SQL can't seal it), which the next job run seals. A later contract migration drops the
-- clear-text branches once every environment has run the job, and makes the unlink write NULL
-- instead (#353).
--
-- Release note (Theo, #269): this is not expand-then-contract. The code before it writes answers
-- in clear, which these CHECKs refuse, and reads them as bare JSON, which fails on `p0.`. Accepted
-- because no public form is open on live yet (D-43): release it on its own, and never roll the
-- Worker back past it.
--
-- Sealed text is longer than what it seals (about 4/3 of its UTF-8 bytes, plus about 80
-- characters), so the sealed limits allow for that: the plain-text limits are still enforced in
-- the code before sealing.
--
-- `forms_answers`, `forms_moves` and `forms_reviews` are leaf tables, so they are rebuilt and every
-- row kept. `forms_responses` is referenced by other tables with ON DELETE CASCADE, so dropping it
-- would delete their rows: it gains two columns instead, and the old `address` column is left
-- empty for new rows.

-- Answers: one per question, sealed per response and question.
CREATE TABLE forms_answers_new (
  response_id TEXT NOT NULL REFERENCES forms_responses (id) ON DELETE CASCADE,
  field_id TEXT NOT NULL CHECK (length(field_id) BETWEEN 1 AND 128),
  data_class TEXT NOT NULL CHECK (
    data_class IN ('public', 'internal', 'personal', 'free-text', 'special')
  ),
  value TEXT NOT NULL CHECK (
    (value GLOB 'e1.v[1-9]*' AND length(value) <= 270000)
    OR (value GLOB 'p0.*' AND json_valid(substr(value, 4)) AND length(value) <= 65539)
  ),
  PRIMARY KEY (response_id, field_id)
) STRICT;

INSERT INTO forms_answers_new (response_id, field_id, data_class, value)
SELECT response_id, field_id, data_class, 'p0.' || value FROM forms_answers;

DROP TABLE forms_answers;
ALTER TABLE forms_answers_new RENAME TO forms_answers;

-- The reply address, sealed, with a keyed blind index so a rights request can find a person's
-- responses without opening every row (plan 22.4). Deleted with the response.
ALTER TABLE forms_responses ADD COLUMN address_ciphertext TEXT CHECK (
  address_ciphertext IS NULL OR (address_ciphertext GLOB 'e1.v[1-9]*' AND length(address_ciphertext) <= 1200)
);
ALTER TABLE forms_responses ADD COLUMN address_index TEXT CHECK (
  address_index IS NULL OR (length(address_index) = 64 AND address_index NOT GLOB '*[^0-9a-f]*')
);
CREATE INDEX forms_responses_address_index ON forms_responses (address_index)
WHERE address_index IS NOT NULL;

-- Moves: the reason a decision needs, sealed.
CREATE TABLE forms_moves_new (
  id TEXT PRIMARY KEY NOT NULL,
  response_id TEXT NOT NULL REFERENCES forms_responses (id) ON DELETE CASCADE,
  transition TEXT NOT NULL CHECK (length(transition) BETWEEN 1 AND 64),
  from_stage TEXT NOT NULL,
  to_stage TEXT NOT NULL,
  reason TEXT CHECK (
    reason IS NULL
    OR (reason GLOB 'e1.v[1-9]*' AND length(reason) <= 12000)
    OR (reason GLOB 'p0.*' AND length(reason) BETWEEN 4 AND 2003)
  ),
  actor TEXT NOT NULL CHECK (length(actor) BETWEEN 1 AND 128),
  at INTEGER NOT NULL
) STRICT;

INSERT INTO forms_moves_new (id, response_id, transition, from_stage, to_stage, reason, actor, at)
SELECT id, response_id, transition, from_stage, to_stage,
  CASE WHEN reason IS NULL THEN NULL ELSE 'p0.' || reason END, actor, at
FROM forms_moves;

DROP TABLE forms_moves;
ALTER TABLE forms_moves_new RENAME TO forms_moves;
CREATE INDEX forms_moves_response ON forms_moves (response_id, at);

-- Reviews: the reviewer's name and comment, sealed. Votes and scores stay in clear so they can be
-- counted; they name a response only by its id.
CREATE TABLE forms_reviews_new (
  id TEXT PRIMARY KEY NOT NULL,
  round_id TEXT NOT NULL REFERENCES forms_review_rounds (id) ON DELETE CASCADE,
  response_id TEXT NOT NULL REFERENCES forms_responses (id) ON DELETE CASCADE,
  reviewer TEXT NOT NULL CHECK (length(reviewer) BETWEEN 1 AND 128),
  reviewer_name TEXT NOT NULL CHECK (
    (reviewer_name GLOB 'e1.v[1-9]*' AND length(reviewer_name) <= 1500)
    OR (reviewer_name GLOB 'p0.*' AND length(reviewer_name) BETWEEN 4 AND 203)
  ),
  status TEXT NOT NULL CHECK (status IN ('submitted', 'conflicted')),
  vote TEXT CHECK (vote IS NULL OR vote IN ('for', 'against', 'abstain')),
  scores TEXT CHECK (scores IS NULL OR (json_valid(scores) AND length(scores) <= 4096)),
  comment TEXT CHECK (
    comment IS NULL
    OR (comment GLOB 'e1.v[1-9]*' AND length(comment) <= 12000)
    OR (comment GLOB 'p0.*' AND length(comment) BETWEEN 4 AND 2003)
  ),
  at INTEGER NOT NULL,
  CHECK (status = 'submitted' OR (vote IS NULL AND scores IS NULL AND comment IS NULL)),
  CHECK (status = 'conflicted' OR (vote IS NULL) <> (scores IS NULL)),
  UNIQUE (round_id, reviewer)
) STRICT;

INSERT INTO forms_reviews_new
  (id, round_id, response_id, reviewer, reviewer_name, status, vote, scores, comment, at)
SELECT id, round_id, response_id, reviewer, 'p0.' || reviewer_name, status, vote, scores,
  CASE WHEN comment IS NULL THEN NULL ELSE 'p0.' || comment END, at
FROM forms_reviews;

DROP TABLE forms_reviews;
ALTER TABLE forms_reviews_new RENAME TO forms_reviews;
CREATE INDEX forms_reviews_response ON forms_reviews (response_id, reviewer);
