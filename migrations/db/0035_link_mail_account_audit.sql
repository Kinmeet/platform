-- Audit action for linking a managed account to its Kinmeet mail account at the
-- switch-over. Linking decides who a mail session acts as, so each link is
-- recorded. Rows only, no rebuild (ADR-0019).
INSERT INTO audit_actions (action, target_table, needs_target) VALUES
  ('link_mail_account', 'people', 1);
