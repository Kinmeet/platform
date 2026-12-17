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
import { groupScopedRoles, p4Roles, type P4Role } from '../privacy/roles'

export const permissions = [
  'forms.create',
  'forms.edit',
  /**
   * Reads a form's live version and the version waiting for approval, with its problems and
   * revision, so a second approver sees what they approve (M0 audit SRV-02). Saves nothing.
   */
  'forms.review',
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
  /** Colleagues by community name, roles and groups only (#234). */
  'directory.read',
  'system.health',
  /** The group's upcoming meets. In one group only (#231). */
  'meets.read_upcoming',
  /** The safety notes for the group's upcoming meets. In one group only. */
  'meets.read_safety_notes',
  /**
   * Records an incident or passes on a concern about the group's meets. Adds
   * a record only: it never lets anyone read records, their own or others'.
   */
  'incidents.report',
  /** The person's own training record, and nobody else's. */
  'training.read_own',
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
  /**
   * Registers, re-keys and removes the apps people sign in to through the
   * platform (#233, ADR-0016). Registering, re-keying and
   * removing need a fresh passkey.
   */
  'apps.manage',
  /**
   * Adds volunteer roles and edits, orders and deletes draft ones (ADR-0020). Drafts show only in
   * the admin. These are the roles we recruit for, not P4 roles.
   */
  'volunteer_roles.edit',
  /**
   * Any change to a listed or open volunteer role, and listing, opening or unlisting one: these
   * change the public site, as publishing a form does, so they need a fresh passkey too.
   */
  'volunteer_roles.publish',
] as const

export type Permission = (typeof permissions)[number]

/** Permissions that need a recent passkey check, within `freshWindowFor` of the permission. */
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
  'volunteer_roles.publish',
])

/**
 * How recent the passkey check must be for a fresh permission. Plan 5.2 set five minutes for all
 * of them; the founder widened it to 30 minutes on 16 December 2026 while they are the only admin,
 * except for `strictFreshPermissions`. Comes back to review when a second person holds an admin
 * role (early-stage settings in CLAUDE.md).
 */
export const FRESH_WITHIN_SECONDS = 30 * 60

/** The window for `strictFreshPermissions`: plan 5.2's five minutes. */
export const STRICT_FRESH_WITHIN_SECONDS = 5 * 60

/**
 * Fresh permissions that keep the five-minute window: opening safeguarding records (SG6, a red
 * line), granting roles and resetting someone's passkeys, which hand access to another person.
 */
export const strictFreshPermissions: ReadonlySet<Permission> = new Set<Permission>([
  'safeguarding.read',
  'roles.grant',
  'passkeys.reset',
])

/** How recent the passkey check must be before acting on this permission. */
export function freshWindowFor(permission: Permission): number {
  return strictFreshPermissions.has(permission) ? STRICT_FRESH_WITHIN_SECONDS : FRESH_WITHIN_SECONDS
}

/**
 * Permissions that only ever concern the person themselves. A group-scoped
 * grant gives these wherever the person is, because they reach no one
 * else's data.
 */
export const ownDataPermissions: ReadonlySet<Permission> = new Set<Permission>([
  'training.read_own',
])

/**
 * What a helper may do, and all they may do (plan 5.4): their group's
 * upcoming meets and safety notes, their own training, and adding an
 * incident or a concern. Nothing that reads anyone else's data, and nothing
 * that needs a fresh passkey, because an own-email account signs in by link.
 */
const helperPermissions: readonly Permission[] = [
  'meets.read_upcoming',
  'meets.read_safety_notes',
  'incidents.report',
  'training.read_own',
]

// Group-scoped roles act in their own group only (`accessFor`). Organisers
// and group safeguarding contacts get their wider portal permissions with
// M2a; until then they have what a helper in their group has, so a helper
// never sees more than the people running the group. Not the directory: it
// covers the whole network (Ezra, #334); a view of their own group is later.
export const rolePermissions: Readonly<Record<P4Role, readonly Permission[]>> = {
  organiser: helperPermissions,
  group_safeguarding_contact: helperPermissions,
  helper: helperPermissions,
  central_team: [
    'submissions.read',
    'submissions.move',
    'safeguarding.hand_over',
    'people.read',
    'groups.manage',
    'directory.read',
  ],
  secretary: [
    'forms.create',
    'forms.edit',
    'forms.review',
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
    'directory.read',
    // The secretary keeps the public site's wording, as it publishes forms (ADR-0020).
    'volunteer_roles.edit',
    'volunteer_roles.publish',
  ],
  treasurer: ['directory.read'],
  // A reader of trustee applications (P4, purposes.ts), so it may read responses.
  safeguarding_lead: [
    'submissions.read',
    'safeguarding.read',
    'safeguarding.hand_over',
    'audit.read',
    'people.read',
    'people.suspend',
    'directory.read',
  ],
  // Reviews what it approves. Records an outcome only on forms whose readers include one of the
  // person's roles, such as the chair, which P4 gives to a trustee.
  trustee: [
    'forms.review',
    'forms.approve_second',
    'submissions.decide',
    'people.read',
    'people.invite',
    'people.close',
    'roles.grant',
    'passkeys.reset',
    'directory.read',
  ],
  // A reader of trustee applications (P4, purposes.ts), which have free text, so it can pass a
  // disclosure to the safeguarding lead (SG6). It cannot read handed-over items.
  chair: [
    'submissions.read',
    'safeguarding.hand_over',
    'audit.read',
    'directory.read',
    'apps.manage',
  ],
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

/**
 * Every network-wide permission the roles give together. Group-scoped roles
 * give nothing here: without a group they have nowhere to act, so a role
 * name with no scope (such as one from Kinmeet mail) never opens anything.
 * Their permissions come through `accessFor`, in their own group only.
 */
export function permissionsFor(roles: readonly P4Role[]): Set<Permission> {
  const result = new Set<Permission>()
  for (const role of roles) {
    if (groupScopedRoles.has(role)) continue
    for (const permission of rolePermissions[role]) result.add(permission)
  }
  return result
}

/** A role held, with the local group it acts in, or null for the whole network. */
export interface RoleGrant {
  role: P4Role
  groupId: string | null
}

/** What a set of grants allows: network-wide, and in particular local groups. */
export interface Access {
  /** Permissions that apply everywhere. */
  permissions: Set<Permission>
  /** Permissions that apply in one local group only, by group id. */
  inGroup: Map<string, Set<Permission>>
}

/**
 * Turns grants into permissions (#231). An unscoped grant of a network role
 * goes through `permissionsFor`. A grant of a group-scoped role gives its
 * permissions in its own group only, except `ownDataPermissions`, which
 * apply wherever the person is. A grant that breaks the scope rules (a
 * group role with no group, or a network role with one) gives nothing.
 */
export function accessFor(grants: readonly RoleGrant[]): Access {
  const network = grants
    .filter((grant) => grant.groupId === null && !groupScopedRoles.has(grant.role))
    .map((grant) => grant.role)
  const access: Access = { permissions: permissionsFor(network), inGroup: new Map() }
  for (const { role, groupId } of grants) {
    if (groupId === null || !groupScopedRoles.has(role)) continue
    let here = access.inGroup.get(groupId)
    if (!here) {
      here = new Set()
      access.inGroup.set(groupId, here)
    }
    for (const permission of rolePermissions[role]) {
      if (ownDataPermissions.has(permission)) access.permissions.add(permission)
      else here.add(permission)
    }
  }
  return access
}

/** Access as the actor carries it, read-only. */
export interface ReadonlyAccess {
  permissions: ReadonlySet<Permission>
  inGroup: ReadonlyMap<string, ReadonlySet<Permission>>
}

/** Whether the access allows the permission in this local group. */
export function mayInGroup(
  access: ReadonlyAccess,
  permission: Permission,
  groupId: string,
): boolean {
  return (
    access.permissions.has(permission) || (access.inGroup.get(groupId)?.has(permission) ?? false)
  )
}

/**
 * The local groups where a group-scoped grant gives the permission, for
 * listing pages. A network-wide permission covers every group, so check
 * `permissions` first.
 */
export function groupsWhere(
  access: Pick<ReadonlyAccess, 'inGroup'>,
  permission: Permission,
): string[] {
  return [...access.inGroup]
    .filter(([, granted]) => granted.has(permission))
    .map(([groupId]) => groupId)
    .sort()
}
