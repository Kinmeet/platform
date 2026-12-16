/**
 * Volunteer roles (ADR-0020). Migration `0028_volunteer_roles.sql` creates the table; this file
 * describes it for Drizzle (ADR-0017), and a test checks the two match. The store in
 * `server/volunteer-roles/store.ts` writes it through bound SQL, as the forms store does, so each
 * change and its audit entry commit in one batch.
 */
import { sql } from 'drizzle-orm'
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const volunteerRoles = sqliteTable(
  'volunteer_roles',
  {
    id: text('id').primaryKey().notNull(),
    slug: text('slug').notNull().unique(),
    status: text('status', { enum: ['draft', 'listed', 'open'] }).notNull(),
    position: integer('position').notNull(),
    revision: integer('revision').notNull().default(1),
    content: text('content').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('volunteer_roles_by_position').on(table.position, table.slug),
    check(
      'volunteer_roles_slug',
      sql`length(${table.slug}) BETWEEN 2 AND 32 AND ${table.slug} NOT GLOB '*[^a-z0-9-]*'
    AND ${table.slug} NOT GLOB '-*' AND ${table.slug} NOT GLOB '*-'`,
    ),
    check('volunteer_roles_position', sql`${table.position} >= 1`),
    check('volunteer_roles_revision', sql`${table.revision} >= 1`),
    check(
      'volunteer_roles_content',
      sql`json_valid(${table.content}) AND length(${table.content}) <= 131072`,
    ),
  ],
)
