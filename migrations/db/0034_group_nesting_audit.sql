-- Audit actions for renaming groups and putting them inside teams or taking them out (#395).
-- Nesting changes who holds a team's roles, so each change is recorded, as membership
-- changes are. Rows only, no rebuild (ADR-0019).
INSERT INTO audit_actions (action, target_table, needs_target) VALUES
  ('rename_group', 'groups', 1),
  ('nest_group', 'group_subgroups', 1),
  ('unnest_group', 'group_subgroups', 1);
