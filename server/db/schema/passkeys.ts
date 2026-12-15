/**
 * Passkeys, sign-in ceremonies and enrolment links (ADR-0016 step 2b, #232).
 *
 * Migration `0017_passkeys.sql` creates these tables; this file describes
 * them for Drizzle (ADR-0017), and a test checks the two match. Times are
 * Unix seconds. Bearer values (the ceremony cookie, the enrolment link) are
 * kept only as a SHA-256.
 */
import { sql } from 'drizzle-orm'
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { people } from './identity'

export const ceremonyPurposes = ['sign_in', 'register', 'step_up'] as const
export type CeremonyPurpose = (typeof ceremonyPurposes)[number]

export const enrolmentKinds = ['first', 'recovery'] as const
export type EnrolmentKind = (typeof enrolmentKinds)[number]

export const deviceTypes = ['singleDevice', 'multiDevice'] as const

export const passkeys = sqliteTable(
  'passkeys',
  {
    id: text('id').primaryKey(),
    personId: text('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    /** Base64url, as the browser gives it. Public. */
    credentialId: text('credential_id').notNull().unique(),
    /** The COSE public key, base64url. */
    publicKey: text('public_key').notNull(),
    counter: integer('counter').notNull().default(0),
    /** JSON array of transport hints. */
    transports: text('transports').notNull().default('[]'),
    deviceType: text('device_type', { enum: deviceTypes }).notNull(),
    backedUp: integer('backed_up', { mode: 'boolean' }).notNull(),
    createdAt: integer('created_at').notNull(),
    lastUsedAt: integer('last_used_at'),
  },
  (table) => [index('passkeys_person_id').on(table.personId)],
)

export const webauthnCeremonies = sqliteTable(
  'webauthn_ceremonies',
  {
    /** SHA-256 of the browser's ceremony cookie. */
    bindingHash: text('binding_hash').primaryKey(),
    purpose: text('purpose', { enum: ceremonyPurposes }).notNull(),
    challenge: text('challenge').notNull(),
    personId: text('person_id').references(() => people.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
  },
  (table) => [
    index('webauthn_ceremonies_expires_at').on(table.expiresAt),
    check(
      'webauthn_ceremonies_short',
      sql`${table.expiresAt} > ${table.createdAt} AND ${table.expiresAt} <= ${table.createdAt} + 600`,
    ),
    check(
      'webauthn_ceremonies_person',
      sql`${table.purpose} = 'sign_in' OR ${table.personId} IS NOT NULL`,
    ),
  ],
)

export const enrolmentLinks = sqliteTable(
  'enrolment_links',
  {
    /** SHA-256 of the link's token. */
    tokenHash: text('token_hash').primaryKey(),
    personId: text('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: enrolmentKinds }).notNull(),
    /** Opaque id of the person who issued it. */
    issuedBy: text('issued_by').notNull(),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
  },
  (table) => [
    index('enrolment_links_person_id').on(table.personId),
    index('enrolment_links_expires_at').on(table.expiresAt),
    check(
      'enrolment_links_short',
      sql`${table.expiresAt} > ${table.createdAt} AND ${table.expiresAt} <= ${table.createdAt} + 86400`,
    ),
  ],
)

export type Passkey = typeof passkeys.$inferSelect
export type WebauthnCeremony = typeof webauthnCeremonies.$inferSelect
export type EnrolmentLink = typeof enrolmentLinks.$inferSelect
