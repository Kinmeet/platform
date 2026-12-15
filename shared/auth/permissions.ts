/**
 * What each P4 role may do on the platform (plan 5.4, #174).
 *
 * Screens and API routes check permissions, never role names. A person's
 * roles come from Kinmeet mail, which is where they are granted; a role the
 * platform does not know is ignored. Roles add up: someone holding several
 * gets every permission any of them gives.
 *
 * Reviewed code only: a new permission, or a role gaining one, is a P4
 * change first and needs the Security Reviewer.
 */
import { p4Roles, type P4Role } from '../privacy/roles'

export const permissions = [
  'forms.create',
  'forms.edit',
  /** Changes the live site, so it needs a fresh passkey check. */
  'forms.publish',
  /** The second approval; forms checks it is a different person. Fresh. */
  'forms.approve_second',
  'submissions.read',
  'submissions.move',
  /** Records an outcome. */
  'submissions.decide',
  'submissions.export',
  /** Deletes now, before the retention date. Fresh. */
  'submissions.delete',
  /** "Pass to safeguarding" on anything with free text. */
  'safeguarding.hand_over',
  /** Opens handed-over disclosures. Lead and deputy only (SG6). Fresh. */
  'safeguarding.read',
  'audit.read',
  'system.health',
  /**
   * People admin (ADR-0016 "Who may do what", #230): the list of people, with
   * community names, status, roles and groups, never an own-email address.
   * Not in the ADR's table, which assumed a list; kept to the roles that act
   * on people or groups.
   */
  'people.read',
  /** Creates an `invited` person. */
  'people.invite',
  /** Suspends and reinstates; ends sessions at once. Fresh. */
  'people.suspend',
  /** Closes an account and ends its roles; deleted 30 days later. Fresh. */
  'people.close',
  /** Grants and ends roles, and moves people in or out of teams that carry roles. Fresh. */
  'roles.grant',
  /** Creates groups and adds or removes members of groups that carry no roles. */
  'groups.manage',
  /** Issues a one-time passkey enrolment link, given out of band. Fresh. */
  'passkeys.reset',
] as const

export type Permission = (typeof permissions)[number]

/** Permissions that need a passkey check within FRESH_WITHIN_SECONDS. */
export const freshPermissions: ReadonlySet<Permission> = new Set<Permission>([
  'forms.publish',
  'forms.approve_second',
  'submissions.export',
  'submissions.delete',
  'safeguarding.read',
  'people.suspend',
  'people.close',
  'roles.grant',
  'passkeys.reset',
])

/** How recent the passkey check must be for a fresh permission (plan 5.2). */
export const FRESH_WITHIN_SECONDS = 5 * 60

// Group-scoped roles (organiser, group safeguarding contact) get their
// permissions with the portal (M2a); until then they reach nothing here.
export const rolePermissions: Readonly<Record<P4Role, readonly Permission[]>> = {
  organiser: [],
  group_safeguarding_contact: [],
  central_team: [
    'submissions.read',
    'submissions.move',
    'safeguarding.hand_over',
    'people.read',
    'groups.manage',
  ],
  secretary: [
    'forms.create',
    'forms.edit',
    'forms.publish',
    'submissions.read',
    'submissions.move',
    'submissions.decide',
    'submissions.export',
    'submissions.delete',
    'safeguarding.hand_over',
    'people.read',
    'people.invite',
    'people.close',
    'roles.grant',
    'groups.manage',
    'passkeys.reset',
  ],
  treasurer: [],
  safeguarding_lead: [
    'safeguarding.read',
    'safeguarding.hand_over',
    'audit.read',
    'people.read',
    'people.suspend',
  ],
  trustee: [
    'forms.approve_second',
    'submissions.decide',
    'people.read',
    'people.invite',
    'people.close',
    'roles.grant',
    'passkeys.reset',
  ],
  chair: ['audit.read'],
  // No personal data, ever (plan 5.6).
  developer: ['system.health'],
}

const known: ReadonlySet<string> = new Set(p4Roles)

/**
 * The P4 roles in a list from the provider, known ones only, in P4 order.
 * Kinmeet mail writes role keys with hyphens by default (`central-team`), and
 * our P4 ids use underscores (`central_team`), so a hyphen counts as an
 * underscore (#186). Nothing else is loosened: case and spelling must match.
 */
export function knownRoles(values: unknown): P4Role[] {
  if (!Array.isArray(values)) return []
  const given = new Set(
    values
      .filter((value): value is string => typeof value === 'string')
      .map((value) => value.replaceAll('-', '_')),
  )
  return p4Roles.filter((role) => known.has(role) && given.has(role))
}

/** Every permission the roles give together. */
export function permissionsFor(roles: readonly P4Role[]): Set<Permission> {
  const result = new Set<Permission>()
  for (const role of roles) for (const permission of rolePermissions[role]) result.add(permission)
  return result
}
