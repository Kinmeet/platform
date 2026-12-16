import type { D1Database } from '@cloudflare/workers-types'
import { nowSeconds } from '../retention'

/**
 * The automatic deletion job's work (P3, P1 Phase 1 "deletion tested").
 *
 * Every personal-data row carries a `delete_after` set when it was stored and
 * moved on only by the event its purpose counts from, so the job only removes rows whose
 * date has passed. It returns counts only, never anything from a row.
 */

export interface DeletionCounts {
  email_log: number
  audit_log: number
  /** Platform sign-in sessions past their 12 hours (#174). */
  sessions: number
  /** ADR-0011 responses, with their answers, moves and reviews (#173). */
  forms_responses: number
  /** Mail sent or received about a response, with it or past its own date (#396). */
  mail_messages: number
  /** People whose account was closed, never accepted or left idle (ADR-0016); roles and memberships go with them. */
  people: number
  /** Provider codes past their 60 seconds, used or not (ADR-0016). */
  oidc_authorization_codes: number
  /** Provider refresh tokens past their end, which is never later than their session's. */
  oidc_refresh_tokens: number
  /** Unfinished passkey ceremonies past their 10 minutes (#232). */
  webauthn_ceremonies: number
  /** Unused enrolment links past their 24 hours (#232). */
  enrolment_links: number
  /** Email sign-in links past their hour, used or not, and those of people deleted now (#232). */
  email_sign_in_links: number
}

export async function deleteExpiredRows(
  db: D1Database,
  now: number = nowSeconds(),
): Promise<DeletionCounts> {
  // Fixed statements with a bound time; one batch, so it runs as a single transaction.
  const [
    codes,
    refreshTokens,
    emailLog,
    auditLog,
    sessions,
    mail,
    ,
    ,
    ,
    ,
    responses,
    ,
    ,
    ,
    ,
    ,
    emailLinks,
    people,
    ceremonies,
    links,
  ] = await db.batch([
    // Provider codes and refresh tokens first: past their date, or going with a session or
    // person this run deletes, so the cascade doesn't add them to those counts.
    db
      .prepare(
        `DELETE FROM oidc_authorization_codes WHERE expires_at <= ?1
           OR session_id IN (SELECT id_hash FROM sessions WHERE expires_at <= ?1)
           OR person_id IN (SELECT id FROM people WHERE delete_after <= ?1)`,
      )
      .bind(now),
    db
      .prepare(
        `DELETE FROM oidc_refresh_tokens WHERE expires_at <= ?1
           OR session_id IN (SELECT id_hash FROM sessions WHERE expires_at <= ?1)
           OR person_id IN (SELECT id FROM people WHERE delete_after <= ?1)`,
      )
      .bind(now),
    db.prepare('DELETE FROM email_log WHERE delete_after <= ?').bind(now),
    // The audit log's trigger refuses to delete an entry before its date by
    // the database's own clock, which would abort the whole batch. Checking
    // the same clock here means a `now` ahead of it can never do that.
    db
      .prepare('DELETE FROM audit_log WHERE delete_after <= ? AND delete_after <= unixepoch()')
      .bind(now),
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
    // Mail about a response goes with it, and a message past its own date goes anyway (#396).
    db
      .prepare(
        `DELETE FROM mail_messages WHERE delete_after <= ?1 OR response_id IN
             (SELECT id FROM forms_responses WHERE delete_after <= ?1)`,
      )
      .bind(now),
    // Answers, moves and reviews first, so the response's own count is only responses. (D1 counts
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
    db
      .prepare(
        `DELETE FROM forms_reviews WHERE response_id IN
             (SELECT id FROM forms_responses WHERE delete_after <= ?)`,
      )
      .bind(now),
    db
      .prepare(
        `DELETE FROM forms_review_rounds WHERE response_id IN
             (SELECT id FROM forms_responses WHERE delete_after <= ?)`,
      )
      .bind(now),
    db.prepare('DELETE FROM forms_responses WHERE delete_after <= ?').bind(now),
    // Memberships and role history first, so `people` counts people only (the cascade is the safety net).
    db
      .prepare(
        'DELETE FROM group_members WHERE person_id IN (SELECT id FROM people WHERE delete_after <= ?)',
      )
      .bind(now),
    db
      .prepare(
        'DELETE FROM role_assignments WHERE person_id IN (SELECT id FROM people WHERE delete_after <= ?)',
      )
      .bind(now),
    db
      .prepare(
        'DELETE FROM passkeys WHERE person_id IN (SELECT id FROM people WHERE delete_after <= ?)',
      )
      .bind(now),
    db
      .prepare(
        'DELETE FROM webauthn_ceremonies WHERE person_id IN (SELECT id FROM people WHERE delete_after <= ?)',
      )
      .bind(now),
    db
      .prepare(
        'DELETE FROM enrolment_links WHERE person_id IN (SELECT id FROM people WHERE delete_after <= ?)',
      )
      .bind(now),
    // Before `people`, so its count is people only (the cascade is the safety net).
    db
      .prepare(
        `DELETE FROM email_sign_in_links WHERE delete_after <= ?1
           OR person_id IN (SELECT id FROM people WHERE delete_after <= ?1)`,
      )
      .bind(now),
    db.prepare('DELETE FROM people WHERE delete_after <= ?').bind(now),
    db.prepare('DELETE FROM webauthn_ceremonies WHERE expires_at <= ?').bind(now),
    db.prepare('DELETE FROM enrolment_links WHERE expires_at <= ?').bind(now),
  ])
  return {
    email_log: emailLog?.meta.changes ?? 0,
    audit_log: auditLog?.meta.changes ?? 0,
    sessions: sessions?.meta.changes ?? 0,
    forms_responses: responses?.meta.changes ?? 0,
    mail_messages: mail?.meta.changes ?? 0,
    people: people?.meta.changes ?? 0,
    oidc_authorization_codes: codes?.meta.changes ?? 0,
    oidc_refresh_tokens: refreshTokens?.meta.changes ?? 0,
    webauthn_ceremonies: ceremonies?.meta.changes ?? 0,
    enrolment_links: links?.meta.changes ?? 0,
    email_sign_in_links: emailLinks?.meta.changes ?? 0,
  }
}
