-- Platform sessions for people who sign in through Kinmeet mail (#174).
--
-- Kinmeet mail is the OpenID Connect provider: it holds each volunteer's own
-- name@ account, their passkeys and the roles they hold in the platform. The
-- platform keeps only a session per signed-in browser, so it can re-check
-- those roles every 15 minutes and sign someone out at once.
--
-- What a row holds, and why:
-- - `id_hash`: SHA-256 of the cookie's random value. The value itself is
--   never stored, so a copy of the table cannot be used to sign in.
-- - `subject`: the mail account's stable id, prefixed (`mail:`). Used as the
--   actor in the audit log and in `updated_by` columns, never an address.
-- - `address` and `display_name`: the person's own name@ address and the name
--   they go by in the community, shown in the admin header only. Never a
--   legal name (the email addresses decision of 15 December 2026).
-- - `roles`: the P4 role ids Kinmeet mail last gave this person here.
-- - `amr`, `auth_time`, `reasserted_at`: how and when they last proved it was
--   them, for the passkey re-check before sensitive actions.
-- - `refresh_ciphertext`: the mail provider's refresh token, encrypted in the
--   Worker with AUTH_SECRET (AES-256-GCM). It is how the platform re-checks.
--
-- Retention (P3): a row is deleted when the person signs out, when the
-- re-check fails, and in any case at `expires_at` (12 hours after sign-in),
-- by the daily deletion job.

CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY NOT NULL CHECK (length(id_hash) = 64 AND id_hash NOT GLOB '*[^0-9a-f]*'),
  subject TEXT NOT NULL CHECK (length(subject) BETWEEN 6 AND 128 AND subject GLOB 'mail:*'),
  address TEXT NOT NULL CHECK (length(address) BETWEEN 3 AND 254),
  display_name TEXT NOT NULL CHECK (length(display_name) <= 100),
  roles TEXT NOT NULL CHECK (json_valid(roles) AND json_type(roles) = 'array' AND length(roles) <= 1024),
  amr TEXT NOT NULL CHECK (json_valid(amr) AND json_type(amr) = 'array' AND length(amr) <= 256),
  auth_time INTEGER NOT NULL,
  reasserted_at INTEGER,
  refresh_ciphertext TEXT NOT NULL CHECK (length(refresh_ciphertext) <= 2048),
  checked_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at > created_at)
) STRICT;

CREATE INDEX sessions_subject ON sessions (subject);
CREATE INDEX sessions_expires_at ON sessions (expires_at);
