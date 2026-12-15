import { applyD1Migrations, env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'

// Migration 0019 (#232, ADR-0016 "Sessions") rebuilds `sessions` so one table holds Kinmeet
// mail sessions and platform passkey sessions. Tested on STEP_DB, which takes the migrations one
// at a time, so a mail session can be stored as 0009 made it before 0019 runs. Made-up data only.
const db = () => env.STEP_DB
const NOW = 1_800_000_000
const HOURS_12 = 12 * 60 * 60
const DAYS_7 = 7 * 24 * 60 * 60
const PERSON = '00000000-0000-4000-8000-0000000a0019'

async function migrate(number: string, through = false) {
  await applyD1Migrations(
    db(),
    env.TEST_DB_MIGRATIONS.filter((m) => {
      const n = m.name.slice(0, 4)
      return through ? n <= number : n < number
    }),
  )
}

beforeEach(async () => {
  // An empty STEP_DB for each test, newest tables first.
  const { results } = await db()
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY rowid DESC`)
    .all<{ name: string }>()
  const drop = results
    .map((r) => r.name)
    .filter((n) => !n.startsWith('_cf_') && !n.startsWith('sqlite_'))
  if (drop.length)
    await db().batch([
      db().prepare('PRAGMA defer_foreign_keys = on'),
      ...drop.map((n) => db().prepare(`DROP TABLE "${n}"`)),
    ])
})

const hash = (c: string) => c.repeat(64)

function mailRow(idHash: string) {
  return db()
    .prepare(
      `INSERT INTO sessions (id_hash, subject, address, display_name, roles, amr, auth_time,
         reasserted_at, refresh_ciphertext, checked_at, created_at, expires_at)
       VALUES (?, 'mail:usr_testorganiser', 'test.organiser@example.org', 'Test Organiser',
         '["secretary"]', '["hwk"]', ?, ?, 'v1.made-up-sealed-value', ?, ?, ?)`,
    )
    .bind(idHash, NOW, NOW, NOW, NOW, NOW + HOURS_12)
}

async function person() {
  await db()
    .prepare(
      `INSERT INTO people (id, kind, call_name_sealed, login_email_sealed, login_email_bidx,
         mailbox_local, status, created_at, created_by, delete_after)
       VALUES (?, 'managed', 'e1.v1.made-up', 'e1.v1.made-up', ?, 'sample', 'active', ?,
         'test', ?)`,
    )
    .bind(PERSON, 'b'.repeat(64), NOW, NOW + 400 * 24 * 60 * 60)
    .run()
}

function personRow(idHash: string, overrides: Record<string, unknown> = {}) {
  const row: Record<string, unknown> = {
    id_hash: idHash,
    subject: `person:${PERSON}`,
    person_id: PERSON,
    amr: '["hwk","user"]',
    auth_time: NOW,
    reasserted_at: NOW,
    checked_at: NOW,
    created_at: NOW,
    expires_at: NOW + HOURS_12,
    ...overrides,
  }
  const columns = Object.keys(row)
  return db()
    .prepare(
      `INSERT INTO sessions (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
    )
    .bind(...Object.values(row))
}

describe('migration 0019: one sessions table', () => {
  it('copies an existing Kinmeet mail session as it was', async () => {
    await migrate('0019')
    await mailRow(hash('a')).run()
    const before = await db().prepare('SELECT * FROM sessions').first()
    await migrate('0019', true)
    const after = await db().prepare('SELECT * FROM sessions').first<Record<string, unknown>>()
    expect(after).toEqual({ ...before, person_id: null })
  })

  it('keeps id_hash as the primary key, and indexes person_id', async () => {
    await migrate('0019', true)
    const { results } = await db()
      .prepare(`SELECT name, pk FROM pragma_table_info('sessions') WHERE pk > 0`)
      .all<{ name: string }>()
    expect(results.map((r) => r.name)).toEqual(['id_hash'])
    const plan = await db()
      .prepare('EXPLAIN QUERY PLAN DELETE FROM sessions WHERE person_id = ?')
      .bind(PERSON)
      .all<{ detail: string }>()
    expect(plan.results.map((r) => r.detail).join(' ')).toContain('sessions_person_id')
  })

  it('stores a platform session with its person and nothing about them in clear', async () => {
    await migrate('0019', true)
    await person()
    await personRow(hash('c')).run()
    for (const [column, value] of [
      ['address', 'test.organiser@example.org'],
      ['display_name', 'Test Organiser'],
      ['roles', '["secretary"]'],
      ['refresh_ciphertext', 'v1.made-up-sealed-value'],
    ] as const) {
      await expect(personRow(hash('d'), { [column]: value }).run(), column).rejects.toThrow(
        /sessions_person_shape/,
      )
    }
    await expect(personRow(hash('d'), { person_id: null }).run()).rejects.toThrow(/CHECK/)
    await expect(personRow(hash('d'), { subject: 'person:someone-else' }).run()).rejects.toThrow(
      /sessions_person_shape/,
    )
  })

  it('needs a refresh token on a mail session, and no person', async () => {
    await migrate('0019', true)
    await person()
    await expect(
      db()
        .prepare(
          `INSERT INTO sessions (id_hash, subject, address, display_name, roles, amr, auth_time,
             checked_at, created_at, expires_at)
           VALUES (?, 'mail:usr_x', 'x@example.org', 'X', '[]', '[]', ?, ?, ?, ?)`,
        )
        .bind(hash('e'), NOW, NOW, NOW, NOW + 60)
        .run(),
    ).rejects.toThrow(/sessions_mail_shape/)
  })

  it('refuses any other subject, and a session longer than 7 days', async () => {
    await migrate('0019', true)
    await person()
    await expect(personRow(hash('f'), { subject: 'other:x' }).run()).rejects.toThrow(/CHECK/)
    await expect(personRow(hash('f'), { expires_at: NOW + DAYS_7 + 1 }).run()).rejects.toThrow(
      /sessions_length/,
    )
    await personRow(hash('f'), { expires_at: NOW + DAYS_7 }).run()
  })

  it('deletes a platform session with its person', async () => {
    await migrate('0019', true)
    await person()
    await personRow(hash('1')).run()
    await db().prepare('DELETE FROM people WHERE id = ?').bind(PERSON).run()
    expect(await db().prepare('SELECT COUNT(*) AS n FROM sessions').first<{ n: number }>()).toEqual(
      { n: 0 },
    )
  })

  it('adds the recovery notice mark to people, empty for everyone', async () => {
    await migrate('0019')
    await person()
    await migrate('0019', true)
    expect(
      await db().prepare('SELECT recovery_notice_at FROM people WHERE id = ?').bind(PERSON).first(),
    ).toEqual({ recovery_notice_at: null })
  })
})
