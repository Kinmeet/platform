/**
 * When a person's record is deleted (P3 row "accounts", D-47; ADR-0016).
 *
 * Every row has a date from the start, so nothing outlives its purpose if
 * the expected event never happens:
 *
 * - **Invited:** 30 days after the invitation, if it is never accepted.
 * - **Active or suspended:** 13 months after the last sign-in (or the
 *   invitation being accepted): 12 months without signing in, then the
 *   30 days a closed account is kept. Each sign-in moves it on.
 * - **Closed:** 30 days after closing (D-47).
 *
 * Deleting a person removes their group memberships and role history with
 * them (ON DELETE CASCADE).
 */
import { addDays, addMonths } from '../utils/retention'

export const INVITATION_DAYS = 30
export const IDLE_MONTHS = 12
export const CLOSED_DAYS = 30

export function invitedDeleteAfter(invitedAt: number): number {
  return addDays(invitedAt, INVITATION_DAYS)
}

export function activeDeleteAfter(lastActiveAt: number): number {
  return addDays(addMonths(lastActiveAt, IDLE_MONTHS), CLOSED_DAYS)
}

export function closedDeleteAfter(closedAt: number): number {
  return addDays(closedAt, CLOSED_DAYS)
}
