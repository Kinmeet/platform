import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'

// The email log (P3: 30 days), from migration 0001. The say hello and application tables that
// migration also made were dropped in 0012 (ADR-0011 phase 4b); forms-phase-4.test.ts covers
// that. Made-up test data only.
const SENT = 1_793_000_000
const LATER = SENT + 30 * 24 * 60 * 60
const FAKE_HMAC = 'a'.repeat(64)

const emailLog = {
  id: '00000000-0000-4000-8000-000000000003',
  to_hmac: FAKE_HMAC,
  template_id: 'application_receipt',
  sent_at: SENT,
  delete_after: LATER,
}

function insert(row: Record<string, unknown>) {
  const columns = Object.keys(row)
  const sql = `INSERT INTO email_log (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`
  return env.DB.prepare(sql)
    .bind(...Object.values(row))
    .run()
}

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM email_log').run()
})

describe('email log', () => {
  it('has only the HMAC of an address, the template and the dates', async () => {
    const { results } = await env.DB.prepare(
      `SELECT name FROM pragma_table_info('email_log')`,
    ).all<{
      name: string
    }>()
    expect(results.map((r) => r.name).sort()).toEqual(
      ['delete_after', 'id', 'sent_at', 'template_id', 'to_hmac'].sort(),
    )
  })

  it('stores a valid row', async () => {
    await insert(emailLog)
    expect(await env.DB.prepare('SELECT count(*) AS n FROM email_log').first()).toEqual({ n: 1 })
  })

  it('only accepts an HMAC, never an address', async () => {
    await expect(insert({ ...emailLog, to_hmac: 'test.fox@example.com' })).rejects.toThrow(/CHECK/)
    await expect(insert({ ...emailLog, to_hmac: 'A'.repeat(64) })).rejects.toThrow(/CHECK/)
  })

  it('keeps strict column types', async () => {
    await expect(insert({ ...emailLog, sent_at: 'yesterday' })).rejects.toThrow()
  })

  it('indexes delete_after for the deletion job', async () => {
    const plan = await env.DB.prepare(
      'EXPLAIN QUERY PLAN DELETE FROM email_log WHERE delete_after <= ?',
    )
      .bind(LATER)
      .all<{ detail: string }>()
    expect(plan.results.map((row) => row.detail).join(' ')).toContain('email_log_delete_after')
  })

  it('indexes the per-address receipt limit lookup', async () => {
    const plan = await env.DB.prepare(
      'EXPLAIN QUERY PLAN SELECT count(*) FROM email_log WHERE to_hmac = ? AND sent_at > ?',
    )
      .bind(FAKE_HMAC, SENT)
      .all<{ detail: string }>()
    expect(plan.results.map((row) => row.detail).join(' ')).toContain('email_log_to_hmac_sent_at')
  })
})
