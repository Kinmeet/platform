-- One sessions table for both ways of signing in (#232, ADR-0016 "Sessions").
--
-- Until the switch-over, managed accounts can sign in through Kinmeet mail
-- (ADR-0012) or with a platform passkey. Both kinds of session live here, so
-- the cookie (`__Host-kinmeet_session`), the hash-only storage and signing
-- out stay the same. Described for Drizzle in server/db/schema/sessions.ts
-- (ADR-0017); a test checks the two match.
--
-- What changes, and why:
-- - `subject` is `mail:<sub>` for a Kinmeet mail session, as before, or
--   `person:<id>` for a platform session. Either is an opaque id, never an
--   address, and is what the audit log records.
-- - `person_id` links a platform session to its `people` row, so deleting
--   the person deletes their sessions, and suspending or closing them can end
--   every session at once (`endSessionsFor`).
-- - A platform session keeps no address, name or roles in clear: the actor is
--   built from `people` and `role_assignments` on every request, so a role
--   that ends or a suspension takes effect at once (no 15-minute lag). The
--   community name and address are opened from their sealed columns only to
--   show them to the person themselves.
-- - A platform session has no refresh token; a mail session must have one.
-- - A session lasts at most 7 days (own-email helpers); managed accounts get
--   12 hours. The code sets the length; the check is the ceiling.
--
-- `people.recovery_notice_at` is set when a recovery link replaces someone's
-- passkeys, and cleared once they have seen the notice at their next sign-in
-- (ADR-0016 "Signing in"). It is a time, not personal data.
--
-- The table is rebuilt (create new, copy, drop, rename) because SQLite can't
-- change a column's NOT NULL or CHECK in place. `id_hash` stays the primary
-- key under the same name, so tables that reference `sessions (id_hash)` keep
-- working after the rename. Every existing (mail) row is copied as it is.
-- Dropping the old table still runs the ON DELETE CASCADE of the provider's
-- codes and refresh tokens (0018), so any of those are removed. None are in
-- use yet, since the provider routes are not live, and losing one would only
-- mean signing in again.
--
-- Retention (P3 "accounts"): unchanged. A row is deleted when the person
-- signs out, when their session is ended, and in any case at `expires_at`,
-- by the daily deletion job.

PRAGMA defer_foreign_keys = on;

CREATE TABLE sessions_new (
  id_hash TEXT PRIMARY KEY NOT NULL CHECK (length(id_hash) = 64 AND id_hash NOT GLOB '*[^0-9a-f]*'),
  subject TEXT NOT NULL CHECK (
    length(subject) BETWEEN 6 AND 128 AND (subject GLOB 'mail:?*' OR subject GLOB 'person:?*')
  ),
  person_id TEXT REFERENCES people (id) ON DELETE CASCADE,
  address TEXT CHECK (length(address) BETWEEN 3 AND 254),
  display_name TEXT CHECK (length(display_name) <= 100),
  roles TEXT CHECK (json_valid(roles) AND json_type(roles) = 'array' AND length(roles) <= 1024),
  amr TEXT NOT NULL CHECK (json_valid(amr) AND json_type(amr) = 'array' AND length(amr) <= 256),
  auth_time INTEGER NOT NULL,
  reasserted_at INTEGER,
  refresh_ciphertext TEXT CHECK (length(refresh_ciphertext) <= 2048),
  checked_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  -- A Kinmeet mail session: its refresh token, and what mail last said about the person.
  CONSTRAINT sessions_mail_shape CHECK (
    subject NOT GLOB 'mail:*' OR (
      person_id IS NULL AND refresh_ciphertext IS NOT NULL AND address IS NOT NULL
      AND display_name IS NOT NULL AND roles IS NOT NULL
    )
  ),
  -- A platform session: its person, and nothing about them in clear.
  CONSTRAINT sessions_person_shape CHECK (
    subject NOT GLOB 'person:*' OR (
      person_id IS NOT NULL AND subject = 'person:' || person_id AND refresh_ciphertext IS NULL
      AND address IS NULL AND display_name IS NULL AND roles IS NULL
    )
  ),
  CONSTRAINT sessions_length CHECK (expires_at > created_at AND expires_at <= created_at + 604800)
) STRICT;

INSERT INTO sessions_new (id_hash, subject, person_id, address, display_name, roles, amr,
  auth_time, reasserted_at, refresh_ciphertext, checked_at, created_at, expires_at)
SELECT id_hash, subject, NULL, address, display_name, roles, amr, auth_time, reasserted_at,
  refresh_ciphertext, checked_at, created_at, expires_at
FROM sessions;

DROP TABLE sessions;
ALTER TABLE sessions_new RENAME TO sessions;

CREATE INDEX sessions_subject ON sessions (subject);
CREATE INDEX sessions_person_id ON sessions (person_id);
CREATE INDEX sessions_expires_at ON sessions (expires_at);

ALTER TABLE people ADD COLUMN recovery_notice_at INTEGER;
