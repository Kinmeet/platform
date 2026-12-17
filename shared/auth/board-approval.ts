/**
 * Roles whose grant is a reserved matter for the board (F4; plan 05.4 and 10.5: "board approves
 * organiser roles"), and the board's own officer roles (F3). Until board decisions are recorded on the platform (plan 11.2, M2a), a grant
 * of one of these must carry a short reference to the approval, such as the date and item of the
 * board meeting. In Phase 1 the founder holds every role (P4 phase 1 exception) and records their
 * own approval the same way. The reference is stored with the grant and the grant is audited.
 */
export const boardApprovedRoles: ReadonlySet<string> = new Set([
  'organiser',
  'group_safeguarding_contact',
  // Board appointments (F3, F4), which reach further than an organiser (the Security Reviewer, #342).
  'secretary',
  'treasurer',
  'trustee',
  'chair',
])

/**
 * A reference, not a note: letters, numbers, spaces and simple punctuation, 3 to 120 characters,
 * and no `@`, so it can't easily hold an address. Never a person's name.
 */
const APPROVAL_REF = /^[\p{L}\p{N} .,:;/#()'-]{3,120}$/u

/** The reference as stored, or null when it isn't one. */
export function cleanApprovalRef(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const ref = value.trim().replace(/\s+/g, ' ')
  return APPROVAL_REF.test(ref) ? ref : null
}
