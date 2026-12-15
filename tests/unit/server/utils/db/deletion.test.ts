import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { SESSION_SECONDS } from '../../../../../server/utils/auth/sessions'
import { signedIn } from '../auth/signed-in'
import nuxtConfig from '../../../../../nuxt.config.ts?raw'
import wranglerConfig from '../../../../../wrangler.jsonc?raw'
import { deleteExpiredRows } from '../../../../../server/utils/db/deletion'
import { parseJsonc } from '../../../helpers/jsonc'

// Made-up test data only.
const NOW = 1_800_000_000
const DAY = 24 * 60 * 60
const RECEIVED = NOW - 400 * DAY

let next = 0
const uuid = () => `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`

async function addHello(deleteAfter: number) {
  await env.DB.prepare(
    `INSERT INTO hello_messages (id, submission_id, call_name, email, message, received_at, delete_after)
     VALUES (?, ?, 'Test Fox', 'test.fox@example.com', 'Made-up message.', ?, ?)`,
  )
    .bind(uuid(), uuid(), RECEIVED, deleteAfter)
    .run()
}

async function addApplication(deleteAfter: number) {
  await env.DB.prepare(
    `INSERT INTO applications (id, submission_id, role, connection_to_founders, call_name, email, answers, received_at, delete_after)
     VALUES (?, ?, 'trustee', 'no', 'Sample Applicant', 'sample@example.org', '{}', ?, ?)`,
  )
    .bind(uuid(), uuid(), RECEIVED, deleteAfter)
    .run()
}

async function addEmailLog(deleteAfter: number) {
  await env.DB.prepare(
    `INSERT INTO email_log (id, to_hmac, template_id, sent_at, delete_after)
     VALUES (?, ?, 'application_receipt', ?, ?)`,
  )
    .bind(uuid(), 'b'.repeat(64), RECEIVED, deleteAfter)
    .run()
}

async function remaining(table: string): Promise<number[]> {
  const { results } = await env.DB.prepare(
    `SELECT delete_after FROM ${table} ORDER BY delete_after`,
  ).all<{
    delete_after: number
  }>()
  return results.map((row) => row.delete_after)
}

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM hello_messages'),
    env.DB.prepare('DELETE FROM form_submissions'),
    env.DB.prepare('DELETE FROM applications'),
    env.DB.prepare('DELETE FROM email_log'),
  ])
})

describe('deleteExpiredRows (retention)', () => {
  it('deletes rows past their date and leaves the others untouched, in every table', async () => {
    for (const add of [addHello, addApplication, addEmailLog]) {
      await add(NOW - DAY)
      await add(NOW)
      await add(NOW + 1)
      await add(NOW + 30 * DAY)
    }

    // Until phase C, a row written to an old table is also copied into
    // `form_submissions` with the same date (ADR-0010, #156), so both go.
    expect(await deleteExpiredRows(env.DB, NOW)).toEqual({
      form_submissions: 4,
      hello_messages: 2,
      applications: 2,
      email_log: 2,
      audit_log: 0,
      sessions: 0,
      forms_responses: 0,
    })

    for (const table of ['hello_messages', 'applications', 'email_log']) {
      expect(await remaining(table)).toEqual([NOW + 1, NOW + 30 * DAY])
    }
    expect(await remaining('form_submissions')).toEqual([
      NOW + 1,
      NOW + 1,
      NOW + 30 * DAY,
      NOW + 30 * DAY,
    ])
  })

  it('deletes a say hello message whose date a reply moved on only when the new date passes', async () => {
    await addHello(NOW - DAY)
    await env.DB.prepare('UPDATE hello_messages SET replied_at = ?, delete_after = ?')
      .bind(NOW - 2 * DAY, NOW + 365 * DAY)
      .run()
    expect((await deleteExpiredRows(env.DB, NOW)).hello_messages).toBe(0)
    expect((await deleteExpiredRows(env.DB, NOW + 365 * DAY)).hello_messages).toBe(1)
  })

  it('deletes an application whose date the told outcome moved on only when the new date passes', async () => {
    await addApplication(NOW - DAY)
    // Recording the outcome replaces the backstop with a later date.
    await env.DB.prepare('UPDATE applications SET outcome_told_at = ?, delete_after = ?')
      .bind(NOW - 10 * DAY, NOW + DAY)
      .run()
    await deleteExpiredRows(env.DB, NOW)
    expect(await remaining('applications')).toEqual([NOW + DAY])
    await deleteExpiredRows(env.DB, NOW + DAY)
    expect(await remaining('applications')).toEqual([])
  })

  it('does nothing on an empty database', async () => {
    expect(await deleteExpiredRows(env.DB, NOW)).toEqual({
      form_submissions: 0,
      hello_messages: 0,
      applications: 0,
      email_log: 0,
      audit_log: 0,
      sessions: 0,
      forms_responses: 0,
    })
  })
})

describe('deleteExpiredRows (sign-in sessions, #174)', () => {
  it('deletes a session at its end, and keeps one still running', async () => {
    await env.DB.prepare('DELETE FROM sessions').run()
    await signedIn(env.DB, { now: NOW - SESSION_SECONDS, subject: 'usr_testended' })
    await signedIn(env.DB, { now: NOW - 60, subject: 'usr_testrunning' })
    expect((await deleteExpiredRows(env.DB, NOW)).sessions).toBe(1)
    const { results } = await env.DB.prepare('SELECT subject FROM sessions').all<{
      subject: string
    }>()
    expect(results.map((row) => row.subject)).toEqual(['mail:usr_testrunning'])
  })
})

describe('deleteExpiredRows (audit log retention)', () => {
  // The audit log refuses to delete an entry before its date by the
  // database's own clock, and those entries cannot be cleared between tests,
  // so these dates are relative to the real time. Made-up entries only.
  const realNow = () => Math.floor(Date.now() / 1000)

  async function addAudit(deleteAfter: number) {
    const id = crypto.randomUUID()
    await env.DB.prepare(
      `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
       VALUES (?, ?, 'test-actor', 'mark_replied', 'hello_messages', ?, ?)`,
    )
      .bind(id, deleteAfter - 731 * DAY, uuid(), deleteAfter)
      .run()
    return id
  }

  async function auditLeft(ids: string[]) {
    const { results } = await env.DB.prepare('SELECT id FROM audit_log').all<{ id: string }>()
    return results
      .map((row) => row.id)
      .filter((id) => ids.includes(id))
      .sort()
  }

  it('deletes audit entries whose 2 years have passed and keeps the others', async () => {
    const now = realNow()
    const past = await addAudit(now - DAY)
    const justPast = await addAudit(now - 1)
    const future = await addAudit(now + DAY)
    const deleted = await deleteExpiredRows(env.DB, now)
    expect(deleted.audit_log).toBe(2)
    expect(await auditLeft([past, justPast, future])).toEqual([future])
  })

  it('never aborts the run when its time is ahead of the database clock', async () => {
    const now = realNow()
    const future = await addAudit(now + DAY)
    await addHello(now + DAY)
    // A `now` past the entry's date, but the database clock is not there yet:
    // the entry stays, and the rest of the batch still runs.
    const deleted = await deleteExpiredRows(env.DB, now + 2 * DAY)
    expect(deleted.hello_messages).toBe(1)
    expect(deleted.audit_log).toBe(0)
    expect(await auditLeft([future])).toEqual([future])
  })
})

interface WranglerLevel {
  triggers?: { crons?: string[] }
  previews?: WranglerLevel
}

describe('deletion schedule', () => {
  const cron = /'([^']+)': \['retention:delete-expired'\]/.exec(nuxtConfig)?.[1]
  const config = parseJsonc(wranglerConfig) as WranglerLevel & {
    env: Record<string, WranglerLevel>
  }

  it('runs daily at 03:17 UTC, as set in nuxt.config.ts', () => {
    expect(cron).toBe('17 3 * * *')
  })

  it('has the same cron at the top level (local) and in staging and live, by name', () => {
    expect(config.triggers?.crons).toEqual([cron])
    expect(config.env.staging?.triggers?.crons).toEqual([cron])
    expect(config.env.live?.triggers?.crons).toEqual([cron])
  })

  it('has no cron in Previews or any other environment', () => {
    // Cloudflare runs Cron Triggers on production only, so one here would be
    // misleading: the deletion job never runs on Previews (ADR-0001).
    expect(config.env.staging?.previews?.triggers).toBeUndefined()
    expect(config.env.live?.previews?.triggers).toBeUndefined()
    expect(Object.keys(config.env).sort()).toEqual(['live', 'staging'])
  })
})
