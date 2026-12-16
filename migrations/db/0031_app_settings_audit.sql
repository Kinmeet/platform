-- Audit actions for changing a registered app after it is registered (the Apps page redesign,
-- 16 December 2026): its redirect addresses, who may use it, and switching it on or off.
-- Before, the only way to change any of these was to remove the app and register it again,
-- which signed everyone out and gave it a new client ID. One row each, no rebuild (ADR-0019).
INSERT INTO audit_actions (action, target_table, needs_target) VALUES
  ('change_oidc_client_redirects', 'oidc_clients', 1),
  ('change_oidc_client_access', 'oidc_clients', 1),
  ('switch_on_oidc_client', 'oidc_clients', 1),
  ('switch_off_oidc_client', 'oidc_clients', 1);
