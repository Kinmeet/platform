-- Passkeys on the platform (#232, ADR-0016 step 2b).
--
-- The platform signs people in itself with passkeys (WebAuthn), through
-- `@simplewebauthn/server`. Described for Drizzle in
-- server/db/schema/passkeys.ts (ADR-0017); a test checks the two match.
--
-- What is kept, and why (P3 row "accounts", D-47):
-- - `passkeys`: the public half of each passkey a person has enrolled. It
--   proves who they are; it can't be used to sign in by anyone who copies the
--   table. No device name, model or label is kept.
-- - `webauthn_ceremonies`: the challenge of a sign-in or enrolment in
--   progress, bound to one browser by a cookie whose value is kept only as
--   a SHA-256. Single use; it lasts 10 minutes.
-- - `enrolment_links`: a one-time link, issued by a second person and given
--   out of band, that lets a managed account enrol its first passkey or
--   recover after losing one. Kept only as a SHA-256; it lasts 24 hours at
--   most and is single use.
--
-- Retention (ADR-0016): passkeys go when revoked and with the person (ON
-- DELETE CASCADE). Ceremonies and enrolment links are deleted when used, and
-- the daily deletion job removes any that expired unused.

CREATE TABLE passkeys (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 8 AND 64),
  person_id TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
  credential_id TEXT NOT NULL UNIQUE CHECK (
    length(credential_id) BETWEEN 16 AND 1366 AND credential_id NOT GLOB '*[^A-Za-z0-9_-]*'
  ),
  public_key TEXT NOT NULL CHECK (
    length(public_key) BETWEEN 16 AND 2048 AND public_key NOT GLOB '*[^A-Za-z0-9_-]*'
  ),
  counter INTEGER NOT NULL DEFAULT 0 CHECK (counter >= 0),
  transports TEXT NOT NULL DEFAULT '[]' CHECK (
    json_valid(transports) AND json_type(transports) = 'array' AND length(transports) <= 256
  ),
  device_type TEXT NOT NULL CHECK (device_type IN ('singleDevice', 'multiDevice')),
  backed_up INTEGER NOT NULL CHECK (backed_up IN (0, 1)),
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
) STRICT;

CREATE INDEX passkeys_person_id ON passkeys (person_id);

CREATE TABLE webauthn_ceremonies (
  binding_hash TEXT PRIMARY KEY NOT NULL CHECK (
    length(binding_hash) = 64 AND binding_hash NOT GLOB '*[^0-9a-f]*'
  ),
  purpose TEXT NOT NULL CHECK (purpose IN ('sign_in', 'register', 'step_up')),
  challenge TEXT NOT NULL CHECK (
    length(challenge) BETWEEN 16 AND 128 AND challenge NOT GLOB '*[^A-Za-z0-9_-]*'
  ),
  person_id TEXT REFERENCES people (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  CONSTRAINT webauthn_ceremonies_short CHECK (
    expires_at > created_at AND expires_at <= created_at + 600
  ),
  -- Only a sign-in may start before we know who it is.
  CONSTRAINT webauthn_ceremonies_person CHECK (purpose = 'sign_in' OR person_id IS NOT NULL)
) STRICT;

CREATE INDEX webauthn_ceremonies_expires_at ON webauthn_ceremonies (expires_at);

CREATE TABLE enrolment_links (
  token_hash TEXT PRIMARY KEY NOT NULL CHECK (
    length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*'
  ),
  person_id TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('first', 'recovery')),
  issued_by TEXT NOT NULL CHECK (length(issued_by) BETWEEN 1 AND 128),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  CONSTRAINT enrolment_links_short CHECK (
    expires_at > created_at AND expires_at <= created_at + 86400
  )
) STRICT;

CREATE INDEX enrolment_links_person_id ON enrolment_links (person_id);
CREATE INDEX enrolment_links_expires_at ON enrolment_links (expires_at);
