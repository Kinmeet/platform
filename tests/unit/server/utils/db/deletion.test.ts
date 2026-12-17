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

// A made-up published form for the responses to belong to. Its definition is never read here.
const FORM = '00000000-0000-4000-8000-00000000d001'
const VERSION = '00000000-0000-4000-8000-00000000d002'

async function addForm() {
  await env.DB.batch([
    env.DB.prepare(
      `INSERT OR IGNORE INTO forms_forms (id, slug, status, live_version, created_at, created_by)
       VALUES (?, 'deletion-test', 'open', 1, ?, 'test-actor')`,
    ).bind(FORM, RECEIVED),
    env.DB.prepare(
      `INSERT OR IGNORE INTO forms_versions
         (id, form_id, state, number, definition, settings, edited_at, edited_by, published_at, published_by)
       VALUES (?, ?, 'published', 1, '{}', '{}', ?, 'test-actor', ?, 'test-actor')`,
    ).bind(VERSION, FORM, RECEIVED, RECEIVED),
  ])
}

/** A made-up sealed address and its index, the shape the CHECKs need; nothing here opens. */
const SEALED_ADDRESS = `e1.v1.${'A'.repeat(54)}.${'A'.repeat(16)}.${'A'.repeat(22)}`

async function addResponse(deleteAfter: number, { sealed = false } = {}) {
  const id = uuid()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO forms_responses (id, submission_id, form_id, version_id, locale, address, address_ciphertext, address_index, stage, received_at, delete_after)
       VALUES (?, ?, ?, ?, 'en-GB', ?, ?, ?, 'received', ?, ?)`,
    ).bind(
      id,
      uuid(),
      FORM,
      VERSION,
      // As migration 0016 leaves an older row, or as a response is stored now (#224).
      sealed ? null : 'test.fox@example.com',
      sealed ? SEALED_ADDRESS : null,
      sealed ? 'f'.repeat(64) : null,
      RECEIVED,
      deleteAfter,
    ),
    env.DB.prepare(
      `INSERT INTO forms_answers (response_id, field_id, data_class, value)
       VALUES (?, 'message', 'free-text', 'p0."Made-up message."')`,
    ).bind(id),
  ])
  return id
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
    `SELECT delete_after FROM ${table} WHERE ${table === 'forms_responses' ? `form_id = '${FORM}'` : '1'} ORDER BY delete_after`,
  ).all<{
    delete_after: number
  }>()
  return results.map((row) => row.delete_after)
}

async function answersLeft(): Promise<number> {
  const row = await env.DB.prepare(
    `SELECT count(*) AS n FROM forms_answers WHERE response_id NOT IN (SELECT id FROM forms_responses)`,
  ).first<{ n: number }>()
  return row?.n ?? 0
}

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM forms_answers'),
    env.DB.prepare('DELETE FROM forms_moves'),
    env.DB.prepare('DELETE FROM forms_reviews'),
    env.DB.prepare('DELETE FROM forms_review_rounds'),
    env.DB.prepare('DELETE FROM forms_responses'),
    env.DB.prepare('DELETE FROM email_log'),
  ])
  await addForm()
})

describe('deleteExpiredRows (retention)', () => {
  it('deletes rows past their date and leaves the others untouched, in every table', async () => {
    for (const add of [addResponse, addEmailLog]) {
      await add(NOW - DAY)
      await add(NOW)
      await add(NOW + 1)
      await add(NOW + 30 * DAY)
    }

    expect(await deleteExpiredRows(env.DB, NOW)).toEqual({
      email_log: 2,
      audit_log: 0,
      sessions: 0,
      forms_responses: 2,
      mail_messages: 0,
      people: 0,
      oidc_authorization_codes: 0,
      oidc_refresh_tokens: 0,
      webauthn_ceremonies: 0,
      enrolment_links: 0,
      email_sign_in_links: 0,
    })

    for (const table of ['forms_responses', 'email_log']) {
      expect(await remaining(table)).toEqual([NOW + 1, NOW + 30 * DAY])
    }
    // A response's answers go with it, never left behind.
    expect(await answersLeft()).toBe(0)
  })

  it('deletes a response whose date a reply or a told outcome moved on only when the new date passes', async () => {
    const id = await addResponse(NOW - DAY)
    await env.DB.prepare('UPDATE forms_responses SET replied_at = ?, delete_after = ? WHERE id = ?')
      .bind(NOW - 2 * DAY, NOW + DAY, id)
      .run()
    expect((await deleteExpiredRows(env.DB, NOW)).forms_responses).toBe(0)
    expect(await remaining('forms_responses')).toEqual([NOW + DAY])
    expect((await deleteExpiredRows(env.DB, NOW + DAY)).forms_responses).toBe(1)
    expect(await remaining('forms_responses')).toEqual([])
  })

  it('deletes a sealed address and its index with the response (Ezra, #269)', async () => {
    await addResponse(NOW - DAY, { sealed: true })
    const kept = await addResponse(NOW + DAY, { sealed: true })
    expect((await deleteExpiredRows(env.DB, NOW)).forms_responses).toBe(1)
    const left = await env.DB.prepare(
      `SELECT group_concat(id) AS ids FROM forms_responses
       WHERE address_ciphertext = ? OR address_index = ?`,
    )
      .bind(SEALED_ADDRESS, 'f'.repeat(64))
      .first<{ ids: string }>()
    expect(left?.ids).toBe(kept)
  })

  it("deletes a response's review rounds and reviews with it, and keeps those of one still kept", async () => {
    // Reviews are reviewers' words about the response, so they never outlive it (#173).
    const review = async (responseId: string) => {
      const round = uuid()
      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO forms_review_rounds (id, response_id, stage, opened_at) VALUES (?, ?, 'vote', ?)`,
        ).bind(round, responseId, RECEIVED),
        env.DB.prepare(
          `INSERT INTO forms_reviews (id, round_id, response_id, reviewer, reviewer_name, status, vote, comment, at)
           VALUES (?, ?, ?, 'mail:usr_testreviewer', 'p0.Test Organiser', 'submitted', 'for', 'p0.A made-up note.', ?)`,
        ).bind(uuid(), round, responseId, RECEIVED),
      ])
    }
    const gone = await addResponse(NOW - DAY)
    const kept = await addResponse(NOW + DAY)
    await review(gone)
    await review(kept)
    expect((await deleteExpiredRows(env.DB, NOW)).forms_responses).toBe(1)
    const left = await env.DB.prepare(
      `SELECT (SELECT group_concat(response_id) FROM forms_reviews) AS reviews,
              (SELECT group_concat(response_id) FROM forms_review_rounds) AS rounds`,
    ).first()
    expect(left).toEqual({ reviews: kept, rounds: kept })
  })

  it('does nothing on an empty database', async () => {
    expect(await deleteExpiredRows(env.DB, NOW)).toEqual({
      email_log: 0,
      audit_log: 0,
      sessions: 0,
      forms_responses: 0,
      mail_messages: 0,
      people: 0,
      oidc_authorization_codes: 0,
      oidc_refresh_tokens: 0,
      webauthn_ceremonies: 0,
      enrolment_links: 0,
      email_sign_in_links: 0,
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
       VALUES (?, ?, 'test-actor', 'view_form_response', 'forms_responses', ?, ?)`,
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
    await addResponse(now + DAY)
    // A `now` past the entry's date, but the database clock is not there yet:
    // the entry stays, and the rest of the batch still runs.
    const deleted = await deleteExpiredRows(env.DB, now + 2 * DAY)
    expect(deleted.forms_responses).toBe(1)
    expect(deleted.audit_log).toBe(0)
    expect(await auditLeft([future])).toEqual([future])
  })
})

interface WranglerLevel {
  triggers?: { crons?: string[] }
  previews?: WranglerLevel
}

describe('deletion schedule', () => {
  // The deletion job runs first; the re-sealing job (ADR-0015) shares its cron and runs after it.
  const cron = /'([^']+)': \['retention:delete-expired'(?:, 'crypto:reseal-forms')?\]/.exec(
    nuxtConfig,
  )?.[1]
  const config = parseJsonc(wranglerConfig) as WranglerLevel & {
    env: Record<string, WranglerLevel>
  }

  it('runs daily at 03:17 UTC, as set in nuxt.config.ts', () => {
    expect(cron).toBe('17 3 * * *')
  })

  it('seals form data left in clear on the same cron as the deletion job', () => {
    expect(nuxtConfig).toContain(
      `'17 3 * * *': ['retention:delete-expired', 'crypto:reseal-forms']`,
    )
  })

  it('has the same cron at the top level (local) and in live, by name', () => {
    expect(config.triggers?.crons).toEqual([cron])
    expect(config.env.live?.triggers?.crons).toEqual([cron])
  })

  it('has no cron in Previews or any other environment', () => {
    // Cloudflare runs Cron Triggers on production only, so one here would be
    // misleading: the deletion job never runs on Previews (ADR-0001).
    expect(config.env.live?.previews?.triggers).toBeUndefined()
    expect(Object.keys(config.env)).toEqual(['live'])
  })
})
