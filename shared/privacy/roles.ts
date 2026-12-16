/**
 * The P4 roles (Roles and access matrix). Roles add up: a person holding
 * several gets the sum, and every role is checked on the server. Before
 * trustees exist the founder holds every role (P4, Phase 1 exception).
 *
 * Reviewed code only: a new role is a P4 change first.
 */
export const p4Roles = [
  'organiser',
  'group_safeguarding_contact',
  /**
   * Someone who helps at their group's meets now and then (plan 5.4, #231).
   * The narrowest role, and the only one an own-email account may hold.
   */
  'helper',
  'central_team',
  'secretary',
  'treasurer',
  /** The safeguarding lead and deputy, who see the same things (P4, SG6). */
  'safeguarding_lead',
  'trustee',
  /** A trustee holding the chair, where P4 says "View (chair)". */
  'chair',
  'developer',
] as const

export type P4Role = (typeof p4Roles)[number]

/**
 * Roles that act in one local group only, so a grant must name the group
 * and its permissions apply in that group alone (ADR-0016, #231).
 */
export const groupScopedRoles: ReadonlySet<P4Role> = new Set<P4Role>([
  'organiser',
  'group_safeguarding_contact',
  'helper',
])

/**
 * Whether only a managed account may hold the role (plan 5.4). Every role
 * is sensitive or frequent, and so managed-only, except `helper`, which an
 * own-email account may hold.
 */
export function managedOnly(role: P4Role): boolean {
  return role !== 'helper'
}
