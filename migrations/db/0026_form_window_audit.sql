-- The audit action for setting when a form opens and closes and how many responses it takes
-- (SRV-06, #225). One row, no rebuild (ADR-0019). Number 0025 is taken by #333.
INSERT INTO audit_actions (action, target_table, needs_target) VALUES
  ('set_form_window', 'forms_forms', 1);

-- When the form's current round started: set when a closed form opens again, or when a window is
-- set after the last round ended. Moving the round-close dates (D-12) only touches responses
-- received since then, so a finished round's responses keep their dates (Ezra, #225). NULL means
-- the first round, which takes every response. Additive, so the code on live ignores it.
ALTER TABLE forms_forms ADD COLUMN round_started_at INTEGER;
