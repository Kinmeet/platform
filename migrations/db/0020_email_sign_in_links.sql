-- Email sign-in links for own-email helpers (#232, ADR-0016 "Signing in").
--
-- An own-email helper asks for a link on /sign-in; the platform sends one to
-- their sign-in address. Managed accounts never get one (ADR-0016): they use
-- a passkey, and an enrolment link given out of band to recover.
--
-- - `token_hash` is the SHA-256 of the link's token. The token itself is only
--   ever in the email.
-- - A link works for 15 minutes (`expires_at`) and once (`used_at`, set in
--   the same statement that checks it, so two clicks can't both sign in).
-- - The row is kept for 1 hour from `created_at` (`delete_after`), used or
--   not, because the rows are also the count for the per-address limit: a
--   few links an hour for one person. Nothing else is kept: no address, no
--   IP address, no browser details. The person is found by the blind index
--   of their sign-in address (a keyed HMAC), and the row holds only their id.
-- - Rows go with the person (ON DELETE CASCADE), and the daily deletion job
--   removes them once `delete_after` has passed.
--
-- Described for Drizzle in server/db/schema/email-links.ts (ADR-0017); a test
-- checks the two match.

CREATE TABLE email_sign_in_links (
  token_hash TEXT PRIMARY KEY NOT NULL CHECK (
    length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*'
  ),
  person_id TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  delete_after INTEGER NOT NULL,
  CONSTRAINT email_sign_in_links_short CHECK (
    expires_at > created_at AND expires_at <= created_at + 900
  ),
  CONSTRAINT email_sign_in_links_kept CHECK (
    delete_after >= expires_at AND delete_after <= created_at + 3600
  )
) STRICT;

CREATE INDEX email_sign_in_links_person_created ON email_sign_in_links (person_id, created_at);
CREATE INDEX email_sign_in_links_delete_after ON email_sign_in_links (delete_after);
