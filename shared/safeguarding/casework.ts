/**
 * Where a safeguarding item is up to, as the lead sets it (design D, the founder, 16 December
 * 2026). Shared by the store and the lead's page. Held in clear beside the sealed item, so the
 * board's numbers (SG6) can be counted without the key; it says nothing about anyone.
 */
export const CASE_STATUSES = ['new', 'handling', 'closed'] as const
export type CaseStatus = (typeof CASE_STATUSES)[number]

/** The longest note the lead may add to an item, in characters. */
export const NOTE_MAX = 4000
