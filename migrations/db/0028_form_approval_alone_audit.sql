-- The audit action for the only admin approving a form version they asked for or changed
-- (the founder, 16 December 2026). While nobody else holds forms.approve_second, the person
-- who asked may approve their own version; the audit log records it under this action so it
-- stays distinguishable from a second person's approval. One row, no rebuild (ADR-0019).
INSERT INTO audit_actions (action, target_table, needs_target) VALUES
  ('approve_form_version_alone', 'forms_forms', 1);
