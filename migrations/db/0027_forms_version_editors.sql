-- Migration number: 0027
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
-- `withdraw_form_version`, the audit action for taking a pending version back to draft, is
-- already allowed by 0023, so this migration leaves `audit_log` alone. It was 0014 until review
-- found that a rebuild there would run after 0021 to 0023 on staging and live, and drop their
-- actions; it never reached `main`, so no database recorded that number.

CREATE TABLE forms_version_editors (
  version_id TEXT NOT NULL REFERENCES forms_versions (id) ON DELETE CASCADE,
  actor TEXT NOT NULL CHECK (length(actor) BETWEEN 1 AND 128),
  PRIMARY KEY (version_id, actor)
) STRICT, WITHOUT ROWID;

INSERT INTO forms_version_editors (version_id, actor)
SELECT id, edited_by FROM forms_versions WHERE state IN ('draft', 'pending');
