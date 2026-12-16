-- How many of a form's responses have ever had a reply, kept on the form so it still counts the
-- ones the daily job has deleted since (the founder, 16 December 2026: the say hello page's
-- "Replied" tile counts every message we replied to, kept or not). It goes up once per response,
-- on its first reply, and never down. A count, not personal data: it names nobody.
-- Additive, so the code on live ignores it.
ALTER TABLE forms_forms ADD COLUMN replied_count INTEGER NOT NULL DEFAULT 0 CHECK (replied_count >= 0);

-- Start it from the replies still on record. Those already deleted can't be counted.
UPDATE forms_forms SET replied_count = (
  SELECT count(*) FROM forms_responses r
  WHERE r.form_id = forms_forms.id AND r.replied_at IS NOT NULL
);

-- The audit action for opening the say hello page's list, which shows each sender's call name
-- and the start of their message, so it is told apart from the ids-only response list (Ezra,
-- #397). One row, no rebuild (ADR-0019).
INSERT INTO audit_actions (action, target_table, needs_target) VALUES
  ('view_say_hello', 'forms_forms', 1);
