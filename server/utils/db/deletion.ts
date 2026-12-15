import type { D1Database } from '@cloudflare/workers-types'
import { nowSeconds } from '../retention'

/**
 * The automatic deletion job's work (P3, P1 Phase 1 "deletion tested").
 *
 * Every personal-data row carries a `delete_after` set when it was stored and
 * moved on by the admin page's actions, so the job only removes rows whose
 * date has passed. It returns counts only, never anything from a row.
 */

export interface DeletionCounts {
  form_submissions: number
  // The old per-form tables keep their rows, and their own dates, until
  // ADR-0010 phase C drops them.
  hello_messages: number
  applications: number
  email_log: number
  audit_log: number
  /** Platform sign-in sessions past their 12 hours (#174). */
  sessions: number
  /** ADR-0011 responses, with their answers and moves (#173). */
  forms_responses: number
}

export async function deleteExpiredRows(
  db: D1Database,
  now: number = nowSeconds(),
): Promise<DeletionCounts> {
  // Fixed statements with a bound time; one batch, so it runs as a single transaction.
  const [submissions, hello, applications, emailLog, auditLog, sessions, , , responses] =
    await db.batch([
      db.prepare('DELETE FROM form_submissions WHERE delete_after <= ?').bind(now),
      db.prepare('DELETE FROM hello_messages WHERE delete_after <= ?').bind(now),
      db.prepare('DELETE FROM applications WHERE delete_after <= ?').bind(now),
      db.prepare('DELETE FROM email_log WHERE delete_after <= ?').bind(now),
      // The audit log's trigger refuses to delete an entry before its date by
      // the database's own clock, which would abort the whole batch. Checking
      // the same clock here means a `now` ahead of it can never do that.
      db
        .prepare('DELETE FROM audit_log WHERE delete_after <= ? AND delete_after <= unixepoch()')
        .bind(now),
      db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
      // Answers and moves first, so the response's own count is only responses. (D1 counts
      // rows a cascade removes in `changes`; the cascade stays as the safety net.)
      db
        .prepare(
          `DELETE FROM forms_answers WHERE response_id IN
             (SELECT id FROM forms_responses WHERE delete_after <= ?)`,
        )
        .bind(now),
      db
        .prepare(
          `DELETE FROM forms_moves WHERE response_id IN
             (SELECT id FROM forms_responses WHERE delete_after <= ?)`,
        )
        .bind(now),
      db.prepare('DELETE FROM forms_responses WHERE delete_after <= ?').bind(now),
    ])
  return {
    form_submissions: submissions?.meta.changes ?? 0,
    hello_messages: hello?.meta.changes ?? 0,
    applications: applications?.meta.changes ?? 0,
    email_log: emailLog?.meta.changes ?? 0,
    audit_log: auditLog?.meta.changes ?? 0,
    sessions: sessions?.meta.changes ?? 0,
    forms_responses: responses?.meta.changes ?? 0,
  }
}
