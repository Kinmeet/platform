import { describe, expect, it } from 'vitest'

// Wrangler applies every migration it has not applied yet, whatever its number, so a gap or a
// repeated number lets staging and live apply the same files in different orders and end with
// different schemas (Theo, #254). Each file's number must follow the one before it, with no gap,
// and match the number its header gives, where it has one (Wrangler writes it; 0001 to 0011
// were written before that and cannot change).
const files = import.meta.glob<string>('../../../migrations/db/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
})
const migrations = Object.entries(files)
  .map(([path, sql]) => ({ name: path.split('/').at(-1)!, sql }))
  .sort((a, b) => a.name.localeCompare(b.name))

describe('D1 migration numbers', () => {
  it('are four digits, a name in snake case and .sql', () => {
    for (const { name } of migrations) expect(name).toMatch(/^\d{4}_[a-z0-9_]+\.sql$/)
  })

  it('run from 0001 with no gap and no number used twice', () => {
    const numbers = migrations.map(({ name }) => Number(name.slice(0, 4)))
    expect(numbers).toEqual(numbers.map((_, index) => index + 1))
  })

  it('match the number in their own header', () => {
    const headed = migrations.filter(({ sql }) => sql.startsWith('-- Migration number:'))
    expect(headed.length).toBeGreaterThan(0)
    for (const { name, sql } of headed)
      expect(sql.split('\n')[0], name).toBe(`-- Migration number: ${name.slice(0, 4)}`)
  })
})
