/**
 * Deletion dates for personal data, from P3 (data map and retention).
 *
 * Every row gets a `delete_after` when it is stored, so data whose P3 trigger
 * never happens (a message we never answer, an application that never reaches
 * a decision) is still deleted. Times are Unix-epoch seconds in UTC, as in the
 * D1 schema.
 */

import type { Purpose, RetentionBase } from '../../shared/privacy/purposes'

/** Admin audit log: 2 years (Phase 1 rule, pending a P3 row). */
export const AUDIT_LOG_RETENTION_MONTHS = 24

/** The current time in Unix-epoch seconds. */
export function nowSeconds(date: Date = new Date()): number {
  return Math.floor(date.getTime() / 1000)
}

/**
 * Adds whole calendar months in UTC. When the target month is shorter, the
 * day is clamped to its last day (31 August plus 6 months is 28 or 29
 * February), so a deletion date never spills into the month after.
 */
export function addMonths(seconds: number, months: number): number {
  const date = new Date(seconds * 1000)
  const day = date.getUTCDate()
  date.setUTCDate(1)
  date.setUTCMonth(date.getUTCMonth() + months)
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()
  date.setUTCDate(Math.min(day, lastDay))
  return Math.floor(date.getTime() / 1000)
}

/** Adds whole days of 24 hours. People's records use it (server/identity/retention.ts). */
export function addDays(seconds: number, days: number): number {
  return seconds + days * 24 * 60 * 60
}

/** Admin audit log: 2 years after the action. */
export function auditLogDeleteAfter(at: number): number {
  return addMonths(at, AUDIT_LOG_RETENTION_MONTHS)
}

/**
 * Safeguarding entries in the audit log (`pass_to_safeguarding`, `open_safeguarding_item`): 6
 * years after the action, as long as the records are likely to be needed, until area 2 sets the
 * rule (#117). They move with the records at the M2c migration.
 */
export const SAFEGUARDING_AUDIT_RETENTION_MONTHS = 72

export function safeguardingAuditDeleteAfter(at: number): number {
  return addMonths(at, SAFEGUARDING_AUDIT_RETENTION_MONTHS)
}

/**
 * Stored forms (ADR-0010): the rule for a version is its P3 purpose's, with
 * the shorter period if the form sets one. A form can never lengthen it.
 */
export interface RetentionRule {
  base: RetentionBase
  months: number
  backstop?: 'round_close'
}

export function retentionRule(purpose: Purpose, retentionMonths?: number): RetentionRule {
  return {
    ...purpose.retention,
    months: Math.min(purpose.retention.months, retentionMonths ?? purpose.retention.months),
  }
}

/**
 * On insert. Kept until a reply: `months` after receipt. Kept until the
 * outcome is told: `months` after the round closes, or after receipt if
 * that is later, so the date is always in the future. A test checks the
 * seeded purposes give the dates P3 sets.
 */
export function deleteAfterReceipt(
  rule: RetentionRule,
  receivedAt: number,
  roundClosesAt: number,
): number {
  const from = rule.backstop === 'round_close' ? Math.max(receivedAt, roundClosesAt) : receivedAt
  return addMonths(from, rule.months)
}

/** On the event the rule counts from (each reply, or the outcome being told). */
export function deleteAfterEvent(rule: RetentionRule, at: number): number {
  return addMonths(at, rule.months)
}
