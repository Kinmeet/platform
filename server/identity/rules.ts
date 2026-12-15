/**
 * Fixed rules about roles that both groups.ts and roles.ts need (ADR-0016).
 * Kept apart so neither module has to import the other for them.
 */
import type { P4Role } from '../../shared/privacy/roles'
import { IdentityError } from './store'

/** Roles that act in one local group only, so a grant must name the group. */
export const groupScopedRoles: ReadonlySet<P4Role> = new Set<P4Role>([
  'organiser',
  'group_safeguarding_contact',
])

/**
 * Roles an own-email account may hold. Every other role is sensitive or
 * frequent and needs a managed account (plan 5.4). Empty until the
 * `helper` role exists (#231), so own-email accounts hold nothing yet.
 */
export const ownEmailRoles: ReadonlySet<P4Role> = new Set<P4Role>([])

/**
 * Roles that need two people to grant or end, however they move: directly,
 * by joining or leaving a team, or by nesting a group (ADR-0016, "Two
 * people for the most sensitive accounts").
 */
export const twoPersonRoles: ReadonlySet<P4Role> = new Set<P4Role>(['safeguarding_lead'])

/** Only this team may hold the safeguarding lead's role as a team (#177 point 4). */
export const SAFEGUARDING_TEAM_SLUG = 'safeguarding'

/**
 * How the caller is allowed to change who holds roles.
 *
 * - `roleGrant`: the caller has checked `roles.grant` with a fresh passkey
 *   (and F4 where it applies). Adding someone to, or removing them from, a
 *   team that carries roles is a role grant. A group manager never passes it.
 * - `confirmedBy`: the opaque id of a second person who confirmed this
 *   change with their own fresh passkey. Needed whenever a role in
 *   `twoPersonRoles` would be granted or ended.
 */
export interface RoleAuthority {
  roleGrant: boolean
  confirmedBy?: string | null
}

/**
 * Refuses a change to a two-person role unless a different person confirmed
 * it, and refuses it outright when the person it is for is the actor or the
 * confirmer: nobody acts on their own lead role (ADR-0016). `subjectIds` are
 * the actor ids the affected person signs in as (`actorIdsOf`).
 */
export function requireTwoPeople(
  roles: readonly P4Role[],
  actorId: string,
  authority: Pick<RoleAuthority, 'confirmedBy'>,
  subjectIds: readonly string[] = [],
): void {
  if (!roles.some((role) => twoPersonRoles.has(role))) return
  if (!authority.confirmedBy || authority.confirmedBy === actorId) {
    throw new IdentityError('two_people_required')
  }
  if (subjectIds.includes(actorId) || subjectIds.includes(authority.confirmedBy)) {
    throw new IdentityError('own_role_change')
  }
}
