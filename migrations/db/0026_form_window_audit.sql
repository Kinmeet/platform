-- The audit action for setting when a form opens and closes and how many responses it takes
-- (SRV-06, #225). One row, no rebuild (ADR-0019). Number 0025 is taken by #333.
INSERT INTO audit_actions (action, target_table, needs_target) VALUES
  ('set_form_window', 'forms_forms', 1);
