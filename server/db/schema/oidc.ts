/**
 * The platform's OpenID Connect provider (ADR-0016 "The provider", #233).
 *
 * Migration `0018_oidc_provider.sql` creates these tables; this file
 * describes them for Drizzle (ADR-0017), and a test checks the two match.
 *
 * Codes and refresh tokens are stored only as SHA-256 hashes. The signing
 * key's private half is sealed in the standard tier (ADR-0015); only the
 * public half is in clear. Times are Unix seconds.
 *
 * Codes and refresh tokens also refer to `sessions (id_hash)` with ON DELETE
 * CASCADE in the migration. `sessions` is not described for Drizzle yet
 * (ADR-0017: old tables are described when their module next changes, which
 * is #232), so that reference lives only in the SQL.
 */
import { sql } from 'drizzle-orm'
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { people } from './identity'

/** A service that signs people in through the platform, such as Kinmeet mail. */
export const oidcClients = sqliteTable(
  'oidc_clients',
  {
    id: text('id').primaryKey(),
    /** The public id the client sends. */
    clientId: text('client_id').notNull().unique(),
    name: text('name').notNull(),
    /** A JSON array of exact https URLs. Never a pattern. */
    redirectUris: text('redirect_uris').notNull(),
    /** SHA-256 of the client secret, or null for a public client (PKCE only). */
    clientSecretHash: text('client_secret_hash'),
    /** The first characters of the secret, to tell secrets apart on screen. */
    clientSecretPrefix: text('client_secret_prefix'),
    disabled: integer('disabled', { mode: 'boolean' }).notNull().default(false),
    /**
     * P4 role ids that may use the client, as a JSON array (migration 0021).
     * Empty here and in `allowedGroups` means anyone who can sign in.
     */
    allowedRoles: text('allowed_roles').notNull().default('[]'),
    /** `groups.id` values whose members (and their subgroups' members) may use the client. */
    allowedGroups: text('allowed_groups').notNull().default('[]'),
    /** An opaque actor id, never a name or address. */
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    check(
      'oidc_clients_secret_pair',
      sql`(${table.clientSecretHash} IS NULL) = (${table.clientSecretPrefix} IS NULL)`,
    ),
  ],
)

/** A one-time code from the authorisation endpoint. Lasts 60 seconds. */
export const oidcAuthorizationCodes = sqliteTable(
  'oidc_authorization_codes',
  {
    id: text('id').primaryKey(),
    codeHash: text('code_hash').notNull().unique(),
    clientId: text('client_id')
      .notNull()
      .references(() => oidcClients.id, { onDelete: 'cascade' }),
    personId: text('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    /** `sessions.id_hash` of the platform session the code was issued from. */
    sessionId: text('session_id').notNull(),
    /** The refresh token chain this code starts, so a replayed code can end it. */
    familyId: text('family_id').notNull(),
    redirectUri: text('redirect_uri').notNull(),
    /** PKCE S256 challenge. */
    codeChallenge: text('code_challenge').notNull(),
    scope: text('scope').notNull(),
    nonce: text('nonce'),
    authTime: integer('auth_time').notNull(),
    expiresAt: integer('expires_at').notNull(),
    usedAt: integer('used_at'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    check(
      'oidc_codes_short_lived',
      sql`${table.expiresAt} > ${table.createdAt} AND ${table.expiresAt} <= ${table.createdAt} + 60`,
    ),
    index('oidc_authorization_codes_expires_at').on(table.expiresAt),
    index('oidc_authorization_codes_person').on(table.personId),
    index('oidc_authorization_codes_session').on(table.sessionId),
  ],
)

/** A refresh token. Rotated on every use; a replay ends its whole family. */
export const oidcRefreshTokens = sqliteTable(
  'oidc_refresh_tokens',
  {
    id: text('id').primaryKey(),
    tokenHash: text('token_hash').notNull().unique(),
    familyId: text('family_id').notNull(),
    clientId: text('client_id')
      .notNull()
      .references(() => oidcClients.id, { onDelete: 'cascade' }),
    personId: text('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    /** `sessions.id_hash`; the token never outlives this session. */
    sessionId: text('session_id').notNull(),
    scope: text('scope').notNull(),
    authTime: integer('auth_time').notNull(),
    expiresAt: integer('expires_at').notNull(),
    usedAt: integer('used_at'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    check(
      'oidc_refresh_tokens_lifetime',
      sql`${table.expiresAt} > ${table.createdAt} AND ${table.expiresAt} <= ${table.createdAt} + 604800`,
    ),
    index('oidc_refresh_tokens_family').on(table.familyId),
    index('oidc_refresh_tokens_expires_at').on(table.expiresAt),
    index('oidc_refresh_tokens_person').on(table.personId),
    index('oidc_refresh_tokens_session').on(table.sessionId),
  ],
)

/** ES256 signing keys, by `kid`. The newest unretired key signs. */
export const oidcSigningKeys = sqliteTable('oidc_signing_keys', {
  kid: text('kid').primaryKey(),
  /** The private JWK, sealed for (`oidc_signing_keys`, kid, `private_jwk`). */
  privateJwkSealed: text('private_jwk_sealed').notNull(),
  /** The public JWK only, as published. */
  publicJwk: text('public_jwk').notNull(),
  createdAt: integer('created_at').notNull(),
  retiredAt: integer('retired_at'),
})

export type OidcClient = typeof oidcClients.$inferSelect
export type OidcAuthorizationCode = typeof oidcAuthorizationCodes.$inferSelect
export type OidcRefreshToken = typeof oidcRefreshTokens.$inferSelect
export type OidcSigningKey = typeof oidcSigningKeys.$inferSelect
