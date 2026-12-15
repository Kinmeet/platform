-- People, their roles and their groups (#230, ADR-0016, plan 5.3).
--
-- The platform's own record of everyone who signs in, so it can become the
-- identity provider (mail chunk 2). Described for Drizzle in
-- server/db/schema/identity.ts (ADR-0017); a test checks the two match.
--
-- Personal data, and why it is here (P3 row "accounts", D-47):
-- - `call_name_sealed`: the name the person goes by in the community, never
--   a legal name. Sealed in the standard tier (plan 22, ADR-0015).
-- - `login_email_sealed`: the address they sign in with (`name@` for a
--   managed account, the address from their application for an own-email
--   helper). Sealed, with `login_email_bidx` (a keyed HMAC) for lookups.
-- - `mailbox_local`: `sample` for `sample@`, managed accounts only.
-- Nothing else about a person is kept: no phone, photo, pronouns, location
-- or reporting line.
--
-- Retention (ADR-0016): every row has `delete_after` from the start. An invitation
-- nobody accepts is deleted 30 days after it was sent; an active account
-- with no sign-in for 12 months is due for closing; a closed account is
-- deleted 30 days after it closed (D-47). Group membership and role rows go
-- with the person (ON DELETE CASCADE).

CREATE TABLE people (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 8 AND 64),
  kind TEXT NOT NULL CHECK (kind IN ('managed', 'own_email')),
  oidc_sub TEXT UNIQUE CHECK (oidc_sub IS NULL OR length(oidc_sub) BETWEEN 1 AND 128),
  call_name_sealed TEXT NOT NULL CHECK (call_name_sealed GLOB 'e1.v*' AND length(call_name_sealed) <= 1024),
  login_email_sealed TEXT NOT NULL CHECK (login_email_sealed GLOB 'e1.v*' AND length(login_email_sealed) <= 2048),
  login_email_bidx TEXT NOT NULL UNIQUE CHECK (length(login_email_bidx) = 64 AND login_email_bidx NOT GLOB '*[^0-9a-f]*'),
  mailbox_local TEXT UNIQUE CHECK (
    mailbox_local IS NULL
    OR (length(mailbox_local) BETWEEN 1 AND 64 AND mailbox_local NOT GLOB '*[^a-z0-9.-]*')
  ),
  status TEXT NOT NULL CHECK (status IN ('invited', 'active', 'suspended', 'closed')),
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL CHECK (length(created_by) BETWEEN 1 AND 128),
  last_sign_in_at INTEGER,
  suspended_at INTEGER,
  closed_at INTEGER,
  purpose TEXT NOT NULL DEFAULT 'accounts' CHECK (purpose = 'accounts'),
  delete_after INTEGER NOT NULL CHECK (delete_after > created_at),
  CONSTRAINT people_mailbox_only_managed CHECK ((kind = 'managed') = (mailbox_local IS NOT NULL)),
  CONSTRAINT people_closed_has_date CHECK ((status = 'closed') = (closed_at IS NOT NULL))
) STRICT;

CREATE INDEX people_delete_after ON people (delete_after);

CREATE TABLE groups (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 8 AND 64),
  kind TEXT NOT NULL CHECK (kind IN ('local_group', 'team')),
  slug TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 2 AND 40),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL CHECK (length(created_by) BETWEEN 1 AND 128),
  CONSTRAINT groups_slug_shape CHECK (slug GLOB '[a-z0-9]*' AND slug NOT GLOB '*[^a-z0-9-]*')
) STRICT;

CREATE TABLE group_members (
  group_id TEXT NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('member', 'manager')),
  added_at INTEGER NOT NULL,
  added_by TEXT NOT NULL CHECK (length(added_by) BETWEEN 1 AND 128),
  PRIMARY KEY (group_id, person_id)
) STRICT;

CREATE INDEX group_members_person ON group_members (person_id);

CREATE TABLE group_subgroups (
  parent_id TEXT NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
  child_id TEXT NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
  added_at INTEGER NOT NULL,
  added_by TEXT NOT NULL CHECK (length(added_by) BETWEEN 1 AND 128),
  PRIMARY KEY (parent_id, child_id),
  CONSTRAINT group_subgroups_not_self CHECK (parent_id <> child_id)
) STRICT;

CREATE INDEX group_subgroups_child ON group_subgroups (child_id);

CREATE TABLE role_assignments (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 8 AND 64),
  person_id TEXT REFERENCES people (id) ON DELETE CASCADE,
  team_id TEXT REFERENCES groups (id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (length(role) BETWEEN 1 AND 64 AND role NOT GLOB '*[^a-z_]*'),
  scope_group_id TEXT REFERENCES groups (id) ON DELETE CASCADE,
  starts_at INTEGER NOT NULL,
  ends_at INTEGER,
  granted_by TEXT NOT NULL CHECK (length(granted_by) BETWEEN 1 AND 128),
  ended_by TEXT CHECK (ended_by IS NULL OR length(ended_by) BETWEEN 1 AND 128),
  CONSTRAINT role_assignments_one_holder CHECK ((person_id IS NULL) <> (team_id IS NULL)),
  CONSTRAINT role_assignments_ends_after_start CHECK (ends_at IS NULL OR ends_at >= starts_at),
  -- A helper always acts in one local group (plan 5.4).
  CONSTRAINT role_assignments_helper_scoped CHECK (role <> 'helper' OR scope_group_id IS NOT NULL)
) STRICT;

CREATE INDEX role_assignments_person ON role_assignments (person_id);
CREATE INDEX role_assignments_team ON role_assignments (team_id);
