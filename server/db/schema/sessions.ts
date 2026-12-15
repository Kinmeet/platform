/**
 * Sign-in sessions (#174, ADR-0016 "Sessions", #232).
 *
 * Migrations `0009_sign_in_sessions.sql` and `0019_platform_sessions.sql`
 * create this table; this file describes it for Drizzle (ADR-0017), and a
 * test checks the two match. One table holds both kinds of session:
 *
 * - `mail:<sub>`: signed in through Kinmeet mail (ADR-0012), with its sealed
 *   refresh token and what mail last said about the person.
 * - `person:<id>`: signed in with a platform passkey. Nothing about the
 *   person is kept here in clear; the actor is built from `people` and
 *   `role_assignments` on every request.
 *
 * Only the SHA-256 of the cookie value is stored. Times are Unix seconds.
 */
import { sql } from 'drizzle-orm'
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { people } from './identity'

export const sessions = sqliteTable(
  'sessions',
  {
    idHash: text('id_hash').primaryKey(),
    subject: text('subject').notNull(),
    personId: text('person_id').references(() => people.id, { onDelete: 'cascade' }),
    address: text('address'),
    displayName: text('display_name'),
    roles: text('roles'),
    amr: text('amr').notNull(),
    authTime: integer('auth_time').notNull(),
    reassertedAt: integer('reasserted_at'),
    refreshCiphertext: text('refresh_ciphertext'),
    checkedAt: integer('checked_at').notNull(),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
  },
  (table) => [
    index('sessions_subject').on(table.subject),
    index('sessions_person_id').on(table.personId),
    index('sessions_expires_at').on(table.expiresAt),
    check(
      'sessions_mail_shape',
      sql`${table.subject} NOT GLOB 'mail:*' OR (${table.personId} IS NULL AND ${table.refreshCiphertext} IS NOT NULL AND ${table.address} IS NOT NULL AND ${table.displayName} IS NOT NULL AND ${table.roles} IS NOT NULL)`,
    ),
    check(
      'sessions_person_shape',
      sql`${table.subject} NOT GLOB 'person:*' OR (${table.personId} IS NOT NULL AND ${table.subject} = 'person:' || ${table.personId} AND ${table.refreshCiphertext} IS NULL AND ${table.address} IS NULL AND ${table.displayName} IS NULL AND ${table.roles} IS NULL)`,
    ),
    check(
      'sessions_length',
      sql`${table.expiresAt} > ${table.createdAt} AND ${table.expiresAt} <= ${table.createdAt} + 604800`,
    ),
  ],
)

export type SessionRecord = typeof sessions.$inferSelect
