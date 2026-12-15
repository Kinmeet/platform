/**
 * Email sign-in links for own-email helpers (ADR-0016 "Signing in", #232).
 *
 * Migration `0020_email_sign_in_links.sql` creates this table; this file
 * describes it for Drizzle (ADR-0017), and a test checks the two match.
 * Only the SHA-256 of a link's token is kept. A link works for 15 minutes and
 * once; the row is kept for an hour, as the count for the per-address limit.
 * Times are Unix seconds.
 */
import { sql } from 'drizzle-orm'
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { people } from './identity'

export const emailSignInLinks = sqliteTable(
  'email_sign_in_links',
  {
    /** SHA-256 of the link's token. */
    tokenHash: text('token_hash').primaryKey(),
    personId: text('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
    /** Set, once, when the link signs someone in. */
    usedAt: integer('used_at'),
    deleteAfter: integer('delete_after').notNull(),
  },
  (table) => [
    index('email_sign_in_links_person_created').on(table.personId, table.createdAt),
    index('email_sign_in_links_delete_after').on(table.deleteAfter),
    check(
      'email_sign_in_links_short',
      sql`${table.expiresAt} > ${table.createdAt} AND ${table.expiresAt} <= ${table.createdAt} + 900`,
    ),
    check(
      'email_sign_in_links_kept',
      sql`${table.deleteAfter} >= ${table.expiresAt} AND ${table.deleteAfter} <= ${table.createdAt} + 3600`,
    ),
  ],
)

export type EmailSignInLink = typeof emailSignInLinks.$inferSelect
