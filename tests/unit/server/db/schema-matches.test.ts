import { env } from 'cloudflare:test'
import { getTableConfig, type SQLiteTable } from 'drizzle-orm/sqlite-core'
import { describe, expect, it } from 'vitest'
import * as identity from '../../../../server/db/schema/identity'
import * as oidc from '../../../../server/db/schema/oidc'

// ADR-0017: Drizzle schemas describe tables that reviewed SQL migrations
// create. This checks every described table against the migrated database,
// so a schema can't drift from the SQL that actually runs.
const tables = [...Object.values(identity), ...Object.values(oidc)].filter(
  (value): value is SQLiteTable =>
    typeof value === 'object' && value !== null && Symbol.for('drizzle:IsDrizzleTable') in value,
)

interface ColumnInfo {
  name: string
  notnull: number
  pk: number
}

describe('Drizzle schemas match the migrated database', () => {
  it('describes at least the identity and provider tables', () => {
    expect(tables.map((table) => getTableConfig(table).name).sort()).toEqual([
      'group_members',
      'group_subgroups',
      'groups',
      'oidc_authorization_codes',
      'oidc_clients',
      'oidc_refresh_tokens',
      'oidc_signing_keys',
      'people',
      'role_assignments',
    ])
  })

  for (const table of tables) {
    const config = getTableConfig(table)
    it(`${config.name}: same columns, nullability and primary key`, async () => {
      // PRAGMA takes no bound parameters; the name comes from our own schema, never from input.
      const { results } = await env.DB.prepare(
        `PRAGMA table_info(${config.name})`,
      ).all<ColumnInfo>()
      const inDb = Object.fromEntries(
        results.map((column) => [
          column.name,
          { notNull: column.notnull === 1 || column.pk > 0, pk: column.pk > 0 },
        ]),
      )
      const compositePk = new Set(
        config.primaryKeys.flatMap((key) => key.columns.map((column) => column.name)),
      )
      const inSchema = Object.fromEntries(
        config.columns.map((column) => [
          column.name,
          {
            notNull: column.notNull || column.primary || compositePk.has(column.name),
            pk: column.primary || compositePk.has(column.name),
          },
        ]),
      )
      expect(inSchema).toEqual(inDb)
    })
  }

  it('leaves the safeguarding store out of every schema (ADR-0009)', () => {
    expect(tables.map((table) => getTableConfig(table).name)).not.toContain('safeguarding_items')
  })
})
