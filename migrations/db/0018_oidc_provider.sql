-- The platform's OpenID Connect provider (#233, ADR-0016 "The provider").
--
-- Ported from the Kinmeet mail fork (AGPL-3.0), so that Kinmeet mail and
-- other Kinmeet services sign people in through the platform. Described for
-- Drizzle in server/db/schema/oidc.ts (ADR-0017); a test checks the two match.
-- 0017 is kept for passkeys (#232), which is being built alongside.
--
-- What changes from the fork:
-- - Clients register redirect URLs exactly. There are no wildcard URLs
--   (RFC 9700 section 2.1), so nothing here stores a pattern.
-- - The fork's per-app roles table is not ported: roles come from
--   `role_assignments` (server/identity/roles.ts).
-- - The ES256 private key is stored sealed in the standard tier (ADR-0015).
--   Only public keys are stored in clear.
-- - Codes and refresh tokens point at a person (`people`) and the platform
--   session they came from (`sessions`), and go with either.
--
-- Personal data, and why it is here (P3 row "accounts", ADR-0016 retention):
-- - `person_id` on codes and refresh tokens: the opaque id of who signed in.
-- - `nonce`, `scope`, `redirect_uri`: what the client asked for; not personal.
-- Codes and tokens themselves are never stored, only their SHA-256 hashes.
--
-- Retention: a code lasts 60 seconds and a refresh token no longer than the
-- session it came from (12 hours or 7 days). `expires_at` is the deletion
-- date, set on insert, and the daily deletion job removes rows past it.
-- Deleting a person or ending a session removes their codes and tokens at
-- once (ON DELETE CASCADE). Clients and signing keys hold no personal data;
-- `created_by` is an opaque actor id, like `granted_by` in role_assignments.

CREATE TABLE oidc_clients (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 8 AND 64),
  client_id TEXT NOT NULL UNIQUE CHECK (length(client_id) BETWEEN 8 AND 100),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  -- A JSON array of exact https URLs, compared character for character.
  redirect_uris TEXT NOT NULL CHECK (
    json_valid(redirect_uris)
    AND json_type(redirect_uris) = 'array'
    AND json_array_length(redirect_uris) BETWEEN 1 AND 10
    AND length(redirect_uris) <= 6000
    AND redirect_uris NOT GLOB '*[*]*'
  ),
  -- Null for a public client, which relies on PKCE alone.
  client_secret_hash TEXT CHECK (
    client_secret_hash IS NULL
    OR (length(client_secret_hash) = 64 AND client_secret_hash NOT GLOB '*[^0-9a-f]*')
  ),
  client_secret_prefix TEXT CHECK (client_secret_prefix IS NULL OR length(client_secret_prefix) BETWEEN 4 AND 16),
  disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1)),
  created_by TEXT NOT NULL CHECK (length(created_by) BETWEEN 1 AND 128),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  CONSTRAINT oidc_clients_secret_pair CHECK ((client_secret_hash IS NULL) = (client_secret_prefix IS NULL))
) STRICT;

CREATE TABLE oidc_authorization_codes (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 8 AND 64),
  code_hash TEXT NOT NULL UNIQUE CHECK (length(code_hash) = 64 AND code_hash NOT GLOB '*[^0-9a-f]*'),
  client_id TEXT NOT NULL REFERENCES oidc_clients (id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES sessions (id_hash) ON DELETE CASCADE,
  -- The refresh token chain this code starts, so a replayed code can end it.
  family_id TEXT NOT NULL CHECK (length(family_id) BETWEEN 8 AND 64),
  redirect_uri TEXT NOT NULL CHECK (length(redirect_uri) BETWEEN 9 AND 500),
  -- PKCE S256 only: base64url of a SHA-256 digest is always 43 characters.
  code_challenge TEXT NOT NULL CHECK (length(code_challenge) = 43 AND code_challenge NOT GLOB '*[^A-Za-z0-9_-]*'),
  scope TEXT NOT NULL CHECK (length(scope) BETWEEN 6 AND 100),
  nonce TEXT CHECK (nonce IS NULL OR length(nonce) BETWEEN 1 AND 255),
  auth_time INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL,
  CONSTRAINT oidc_codes_short_lived CHECK (expires_at > created_at AND expires_at <= created_at + 60)
) STRICT;

CREATE INDEX oidc_authorization_codes_expires_at ON oidc_authorization_codes (expires_at);
CREATE INDEX oidc_authorization_codes_person ON oidc_authorization_codes (person_id);
CREATE INDEX oidc_authorization_codes_session ON oidc_authorization_codes (session_id);

CREATE TABLE oidc_refresh_tokens (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 8 AND 64),
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
  family_id TEXT NOT NULL CHECK (length(family_id) BETWEEN 8 AND 64),
  client_id TEXT NOT NULL REFERENCES oidc_clients (id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES sessions (id_hash) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK (length(scope) BETWEEN 6 AND 100),
  auth_time INTEGER NOT NULL,
  -- Never later than the session's own end; 7 days (own-email helpers) is the longest.
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL,
  CONSTRAINT oidc_refresh_tokens_lifetime CHECK (expires_at > created_at AND expires_at <= created_at + 604800)
) STRICT;

CREATE INDEX oidc_refresh_tokens_family ON oidc_refresh_tokens (family_id);
CREATE INDEX oidc_refresh_tokens_expires_at ON oidc_refresh_tokens (expires_at);
CREATE INDEX oidc_refresh_tokens_person ON oidc_refresh_tokens (person_id);
CREATE INDEX oidc_refresh_tokens_session ON oidc_refresh_tokens (session_id);

CREATE TABLE oidc_signing_keys (
  kid TEXT PRIMARY KEY NOT NULL CHECK (length(kid) BETWEEN 8 AND 64 AND kid NOT GLOB '*[^A-Za-z0-9_-]*'),
  -- The ES256 private key as a JWK, sealed for (oidc_signing_keys, kid, private_jwk).
  private_jwk_sealed TEXT NOT NULL CHECK (private_jwk_sealed GLOB 'e1.v*' AND length(private_jwk_sealed) <= 2048),
  -- The public half only, as published in the JWKS.
  public_jwk TEXT NOT NULL CHECK (
    json_valid(public_jwk)
    AND json_type(public_jwk) = 'object'
    AND json_extract(public_jwk, '$.d') IS NULL
    AND length(public_jwk) <= 1024
  ),
  created_at INTEGER NOT NULL,
  retired_at INTEGER CHECK (retired_at IS NULL OR retired_at >= created_at)
) STRICT;
