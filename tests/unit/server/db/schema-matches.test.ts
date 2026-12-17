import { env } from 'cloudflare:test'
import { getTableConfig, type SQLiteTable } from 'drizzle-orm/sqlite-core'
import { describe, expect, it } from 'vitest'

// ADR-0017: Drizzle schemas describe tables that reviewed SQL migrations
// create. This checks every described table, in every schema file, against
// the migrated database, so a schema can't drift from the SQL that runs.
const schemaFiles = import.meta.glob<Record<string, unknown>>('../../../../server/db/schema/*.ts', {
  eager: true,
})
const tables = Object.values(schemaFiles)
  .flatMap((module) => Object.values(module))
  .filter(
    (value): value is SQLiteTable =>
      typeof value === 'object' && value !== null && Symbol.for('drizzle:IsDrizzleTable') in value,
  )

interface ColumnInfo {
  name: string
  notnull: number
  pk: number
}

describe('Drizzle schemas match the migrated database', () => {
  it('reads every schema file', () => {
    expect(Object.keys(schemaFiles).length).toBeGreaterThan(0)
  })

  it('describes at least the identity, passkey, session, provider, audit action and volunteer role tables', () => {
    expect(tables.map((table) => getTableConfig(table).name).sort()).toEqual([
      'audit_actions',
      'email_sign_in_links',
      'enrolment_links',
      'group_members',
      'group_subgroups',
      'groups',
      'oidc_authorization_codes',
      'oidc_clients',
      'oidc_refresh_tokens',
      'oidc_signing_keys',
      'passkeys',
      'people',
      'role_assignments',
      'sessions',
      'volunteer_roles',
      'webauthn_ceremonies',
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

    it(`${config.name}: same named checks`, async () => {
      const row = await env.DB.prepare(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
      )
        .bind(config.name)
        .first<{ sql: string }>()
      const inDb = [...(row?.sql ?? '').matchAll(/CONSTRAINT (\w+) CHECK/g)].map((m) => m[1])
      expect(config.checks.map((check) => check.name).sort()).toEqual(inDb.sort())
    })
  }

  it('leaves the safeguarding store out of every schema, though the table exists (ADR-0009)', async () => {
    expect(tables.map((table) => getTableConfig(table).name)).not.toContain('safeguarding_items')
    // Without this, the check above would pass even if the table were renamed.
    const row = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'safeguarding_items'",
    ).first<{ name: string }>()
    expect(row?.name).toBe('safeguarding_items')
  })
})
