/**
 * The audit actions (SRV-14, #228, ADR-0019).
 *
 * Migration `0024_audit_actions.sql` creates this table; this file describes it for Drizzle
 * (ADR-0017), and a test checks the two match. One row per action and the table it names, with
 * whether an entry must name a row. A trigger on `audit_log` refuses any entry that isn't one of
 * these rows, and triggers keep this table append-only: a new action is a row added by a
 * migration. `audit_log` itself is not described here; it is written only through bound SQL.
 */
import { sql } from 'drizzle-orm'
import { check, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const auditActions = sqliteTable(
  'audit_actions',
  {
    action: text('action').notNull(),
    targetTable: text('target_table').notNull(),
    needsTarget: integer('needs_target').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.action, table.targetTable] }),
    check(
      'audit_actions_action',
      sql`length(${table.action}) BETWEEN 1 AND 64 AND ${table.action} NOT GLOB '*[^a-z_]*'`,
    ),
    check(
      'audit_actions_target_table',
      sql`length(${table.targetTable}) BETWEEN 1 AND 64 AND ${table.targetTable} NOT GLOB '*[^a-z_]*'`,
    ),
  ],
)
