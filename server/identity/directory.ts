/**
 * The volunteer directory (#234, plan 08.2 and 08.3, identity 2d).
 *
 * Signed-in volunteers see their colleagues by community name, the roles
 * they hold and the groups they are in, and nothing else: no sign-in
 * address, mailbox, legal name, photo, phone number or location (firm
 * rule 3, P3). Only people whose account is active are listed; someone
 * invited but not yet signed in, suspended or closed is left out.
 *
 * Everything is read in a handful of queries and put together here, so the
 * cost does not grow with the number of people (D1 limits queries per
 * request). The roles are worked out with the same rules as `activeGrants`,
 * and a test checks the two agree. The sign-in address column is never
 * selected, so it can't be opened or returned by mistake.
 *
 * The caller has checked `directory.read`.
 */
import { and, eq, gt, isNull, lte, or } from 'drizzle-orm'
import { p4Roles, type P4Role } from '../../shared/privacy/roles'
import { open } from '../crypto/envelope'
import {
  groupMembers,
  groupSubgroups,
  groups,
  people,
  roleAssignments,
  type GroupKind,
  type MemberRole,
} from '../db/schema/identity'
import { canHold, isP4Role } from './roles'
import { twoPersonRoles } from './rules'
import { nowSeconds, type IdentityStore } from './store'

/** A group as the directory names it: its public name, never a person's. */
export interface DirectoryGroupRef {
  id: string
  slug: string
  name: string
  kind: GroupKind
}

/** A role someone holds, and the local group it acts in, if any. */
export interface DirectoryRole {
  role: P4Role
  /** The local group the role is limited to, or null for the whole network. */
  group: DirectoryGroupRef | null
}

/** One colleague. These fields and no others. */
export interface DirectoryPerson {
  id: string
  callName: string
  roles: DirectoryRole[]
  /** The groups they were added to directly, and whether they manage each. */
  groups: (DirectoryGroupRef & { member: MemberRole })[]
}

/** A colleague as a group lists them. */
export interface DirectoryMember {
  id: string
  callName: string
}

export interface DirectoryGroup extends DirectoryGroupRef {
  /** Roles the group holds itself, which its members hold while they are in it. */
  roles: DirectoryRole[]
  managers: DirectoryMember[]
  members: DirectoryMember[]
  /** Groups directly inside this one: their members count as being in this one too. */
  subgroups: DirectoryGroupRef[]
  /** Groups this one sits directly inside. */
  parents: DirectoryGroupRef[]
}

export interface Directory {
  people: DirectoryPerson[]
  groups: DirectoryGroup[]
}

const byName = new Intl.Collator('en-GB', { sensitivity: 'base', numeric: true })

/** Everyone active, with their roles and groups, and every group with its members. */
export async function readDirectory(
  store: IdentityStore,
  now: number = nowSeconds(),
): Promise<Directory> {
  const [personRows, groupRows, memberRows, nestRows, assignmentRows] = await Promise.all([
    // Never the sign-in address, mailbox or anything else: only what is shown or needed for rules.
    store.db
      .select({ id: people.id, kind: people.kind, callNameSealed: people.callNameSealed })
      .from(people)
      .where(eq(people.status, 'active')),
    store.db
      .select({ id: groups.id, slug: groups.slug, name: groups.name, kind: groups.kind })
      .from(groups),
    store.db
      .select({
        groupId: groupMembers.groupId,
        personId: groupMembers.personId,
        role: groupMembers.role,
      })
      .from(groupMembers),
    store.db
      .select({ parentId: groupSubgroups.parentId, childId: groupSubgroups.childId })
      .from(groupSubgroups),
    store.db
      .select({
        personId: roleAssignments.personId,
        teamId: roleAssignments.teamId,
        role: roleAssignments.role,
        scopeGroupId: roleAssignments.scopeGroupId,
      })
      .from(roleAssignments)
      .where(
        and(
          lte(roleAssignments.startsAt, now),
          or(isNull(roleAssignments.endsAt), gt(roleAssignments.endsAt, now)),
        ),
      ),
  ])

  const groupById = new Map<string, DirectoryGroupRef>(
    groupRows.map((row) => [
      row.id,
      { id: row.id, slug: row.slug, name: row.name, kind: row.kind },
    ]),
  )
  const ref = (id: string | null): DirectoryGroupRef | null =>
    id === null ? null : (groupById.get(id) ?? null)

  const parentsOf = new Map<string, string[]>()
  const childrenOf = new Map<string, string[]>()
  for (const { parentId, childId } of nestRows) {
    parentsOf.set(childId, [...(parentsOf.get(childId) ?? []), parentId])
    childrenOf.set(parentId, [...(childrenOf.get(parentId) ?? []), childId])
  }
  /** The group and every group above it, as `groupAndAncestors` works it out. */
  const upFrom = (groupId: string): Set<string> => {
    const seen = new Set<string>([groupId])
    const queue = [groupId]
    while (queue.length > 0) {
      for (const parent of parentsOf.get(queue.shift()!) ?? []) {
        if (seen.has(parent)) continue
        seen.add(parent)
        queue.push(parent)
      }
    }
    return seen
  }

  const directRoles = new Map<string, typeof assignmentRows>()
  const teamRoles = new Map<string, typeof assignmentRows>()
  for (const row of assignmentRows) {
    if (!isP4Role(row.role)) continue
    if (row.personId !== null)
      directRoles.set(row.personId, [...(directRoles.get(row.personId) ?? []), row])
    else if (row.teamId !== null)
      teamRoles.set(row.teamId, [...(teamRoles.get(row.teamId) ?? []), row])
  }

  const active = new Map<string, { kind: (typeof personRows)[number]['kind']; callName: string }>()
  for (const row of personRows) {
    active.set(row.id, {
      kind: row.kind,
      callName: await open(
        store.ring,
        { table: 'people', id: row.id, column: 'call_name' },
        row.callNameSealed,
      ),
    })
  }

  const membershipsOf = new Map<string, typeof memberRows>()
  const membersOf = new Map<string, typeof memberRows>()
  for (const row of memberRows) {
    if (!active.has(row.personId) || !groupById.has(row.groupId)) continue
    membershipsOf.set(row.personId, [...(membershipsOf.get(row.personId) ?? []), row])
    membersOf.set(row.groupId, [...(membersOf.get(row.groupId) ?? []), row])
  }

  const roleOrder = (a: DirectoryRole, b: DirectoryRole) =>
    p4Roles.indexOf(a.role) - p4Roles.indexOf(b.role) ||
    byName.compare(a.group?.name ?? '', b.group?.name ?? '')

  const directory: DirectoryPerson[] = []
  for (const [personId, person] of active) {
    const memberships = membershipsOf.get(personId) ?? []
    const direct = new Set(memberships.map((membership) => membership.groupId))
    const inGroups = new Set<string>()
    for (const groupId of direct) for (const id of upFrom(groupId)) inGroups.add(id)

    const held = [
      ...(directRoles.get(personId) ?? []),
      ...[...inGroups].flatMap((groupId) => teamRoles.get(groupId) ?? []),
    ]
    const seen = new Set<string>()
    const roles: DirectoryRole[] = []
    for (const { role, scopeGroupId, teamId } of held) {
      if (!isP4Role(role) || !canHold(person.kind, role)) continue
      // As `activeGrants`: a two-person role held by a team reaches its own members only.
      if (teamId !== null && twoPersonRoles.has(role) && !direct.has(teamId)) continue
      const key = `${role}:${scopeGroupId ?? ''}`
      if (seen.has(key)) continue
      seen.add(key)
      roles.push({ role, group: ref(scopeGroupId) })
    }

    directory.push({
      id: personId,
      callName: person.callName,
      roles: roles.sort(roleOrder),
      groups: memberships
        .map((membership) => ({ ...groupById.get(membership.groupId)!, member: membership.role }))
        .sort((a, b) => byName.compare(a.name, b.name)),
    })
  }
  directory.sort((a, b) => byName.compare(a.callName, b.callName) || a.id.localeCompare(b.id))

  const asMember = (row: (typeof memberRows)[number]): DirectoryMember => ({
    id: row.personId,
    callName: active.get(row.personId)!.callName,
  })
  const memberOrder = (a: DirectoryMember, b: DirectoryMember) =>
    byName.compare(a.callName, b.callName) || a.id.localeCompare(b.id)
  const refs = (ids: readonly string[]) =>
    ids
      .map((id) => groupById.get(id))
      .filter((group): group is DirectoryGroupRef => group !== undefined)
      .sort((a, b) => byName.compare(a.name, b.name))

  const groupList: DirectoryGroup[] = [...groupById.values()]
    .sort((a, b) => byName.compare(a.name, b.name))
    .map((group) => {
      const members = membersOf.get(group.id) ?? []
      const seen = new Set<string>()
      const roles: DirectoryRole[] = []
      for (const { role, scopeGroupId } of teamRoles.get(group.id) ?? []) {
        if (!isP4Role(role)) continue
        const key = `${role}:${scopeGroupId ?? ''}`
        if (seen.has(key)) continue
        seen.add(key)
        roles.push({ role, group: ref(scopeGroupId) })
      }
      return {
        ...group,
        roles: roles.sort(roleOrder),
        managers: members
          .filter((row) => row.role === 'manager')
          .map(asMember)
          .sort(memberOrder),
        members: members
          .filter((row) => row.role === 'member')
          .map(asMember)
          .sort(memberOrder),
        subgroups: refs(childrenOf.get(group.id) ?? []),
        parents: refs(parentsOf.get(group.id) ?? []),
      }
    })

  return { people: directory, groups: groupList }
}
