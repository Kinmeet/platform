/**
 * Local groups and teams (ADR-0016, plan 08.3).
 *
 * A **local group** is a place (Leeds); a **team** is a set of people with a
 * job (the board, the central team, safeguarding). Both have members, and a
 * member may be a manager, who can add and remove members but can't grant
 * roles. Groups nest: everyone in a subgroup also counts as being in its
 * parent, so "Leeds volunteers" can sit inside "all group volunteers".
 *
 * Groups and roles are the one access model for every tool: shared inboxes,
 * drives and the calendar grant access to a group or a role, never to a
 * list of people kept elsewhere.
 */
import type { BatchItem } from 'drizzle-orm/batch'
import { and, eq, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm'
import { p4Roles, type P4Role } from '../../shared/privacy/roles'
import {
  groupMembers,
  people,
  roleAssignments,
  groupSubgroups,
  groups,
  type Group,
  type GroupKind,
  type MemberRole,
} from '../db/schema/identity'
import { actorIdsOf } from './people'
import { ownEmailRoles, requireTwoPeople, type RoleAuthority } from './rules'
import { IdentityError, nowSeconds, type IdentityStore } from './store'

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])$/

export function cleanSlug(value: string): string {
  const slug = value.trim().toLowerCase()
  if (!SLUG.test(slug) || slug.includes('--')) throw new IdentityError('group_slug_invalid')
  return slug
}

function cleanName(value: string): string {
  const name = value.trim().replace(/\s+/g, ' ')
  if (name.length < 1 || name.length > 80) throw new IdentityError('group_name_invalid')
  return name
}

export async function createGroup(
  store: IdentityStore,
  input: { kind: GroupKind; slug: string; name: string },
  actorId: string,
  now: number = nowSeconds(),
  also: (groupId: string) => BatchItem<'sqlite'>[] = () => [],
): Promise<string> {
  const slug = cleanSlug(input.slug)
  const name = cleanName(input.name)
  const taken = await store.db.select({ id: groups.id }).from(groups).where(eq(groups.slug, slug))
  if (taken.length > 0) throw new IdentityError('group_slug_taken')
  const id = crypto.randomUUID()
  await store.db.batch([
    store.db
      .insert(groups)
      .values({ id, kind: input.kind, slug, name, createdAt: now, createdBy: actorId }),
    ...also(id),
  ])
  return id
}

/** Renames a group or team. Its short name stays, since links and addresses use it. */
export async function renameGroup(
  store: IdentityStore,
  id: string,
  name: string,
  also: BatchItem<'sqlite'>[] = [],
): Promise<void> {
  const clean = cleanName(name)
  // The same name: nothing changes, so nothing is written, not even the audit entry (Theo, #409).
  const [current] = await store.db
    .select({ name: groups.name })
    .from(groups)
    .where(eq(groups.id, id))
    .limit(1)
  if (current?.name === clean) return
  await store.db.batch([
    store.db.update(groups).set({ name: clean }).where(eq(groups.id, id)),
    ...also,
  ])
}

export async function getGroup(store: IdentityStore, id: string): Promise<Group | null> {
  const rows = await store.db.select().from(groups).where(eq(groups.id, id)).limit(1)
  return rows[0] ?? null
}

export async function getGroupBySlug(store: IdentityStore, slug: string): Promise<Group | null> {
  const rows = await store.db.select().from(groups).where(eq(groups.slug, slug)).limit(1)
  return rows[0] ?? null
}

/**
 * The roles that being in this group gives someone now: those held by the
 * group itself and by every group above it.
 */
export async function rolesConferredBy(
  store: IdentityStore,
  groupId: string,
  now: number = nowSeconds(),
): Promise<P4Role[]> {
  const holders = await groupAndAncestors(store, groupId)
  const rows = await store.db
    .selectDistinct({ role: roleAssignments.role })
    .from(roleAssignments)
    .where(
      and(
        inArray(roleAssignments.teamId, holders),
        lte(roleAssignments.startsAt, now),
        or(isNull(roleAssignments.endsAt), gt(roleAssignments.endsAt, now)),
      ),
    )
  return p4Roles.filter((role) => rows.some((row) => row.role === role))
}

/**
 * How the caller is allowed to change membership (see `RoleAuthority`).
 * Kept as its own name because routes pass it for membership changes.
 */
export type MembershipAuthority = RoleAuthority

/**
 * Refuses a membership change that moves roles unless the caller may grant
 * them: `roles.grant` for any role, and a second person for a two-person role.
 */
function requireRoleAuthority(
  conferred: readonly P4Role[],
  actorId: string,
  authority: MembershipAuthority,
  subjectIds: readonly string[] = [],
): void {
  if (conferred.length === 0) return
  if (!authority.roleGrant) throw new IdentityError('membership_is_role_grant')
  requireTwoPeople(conferred, actorId, authority, subjectIds)
}

/** Adds someone, or changes whether they manage the group. */
export async function setMember(
  store: IdentityStore,
  groupId: string,
  personId: string,
  role: MemberRole,
  actorId: string,
  authority: MembershipAuthority,
  now: number = nowSeconds(),
  also: BatchItem<'sqlite'>[] = [],
): Promise<void> {
  const conferred = await rolesConferredBy(store, groupId, now)
  requireRoleAuthority(conferred, actorId, authority, await actorIdsOf(store, personId))
  if (conferred.length > 0) {
    const person = await store.db
      .select({ kind: people.kind })
      .from(people)
      .where(eq(people.id, personId))
      .limit(1)
    if (!person[0]) throw new IdentityError('person_not_found')
    if (
      person[0].kind === 'own_email' &&
      conferred.some((granted) => !ownEmailRoles.has(granted))
    ) {
      throw new IdentityError('role_not_for_own_email')
    }
  }
  await store.db.batch([
    store.db
      .insert(groupMembers)
      .values({ groupId, personId, role, addedAt: now, addedBy: actorId })
      .onConflictDoUpdate({ target: [groupMembers.groupId, groupMembers.personId], set: { role } }),
    ...also,
  ])
}

/** Removes someone. Leaving a team that carries roles ends them, so it is a role change too. */
export async function removeMember(
  store: IdentityStore,
  groupId: string,
  personId: string,
  actorId: string,
  authority: MembershipAuthority,
  now: number = nowSeconds(),
  also: BatchItem<'sqlite'>[] = [],
): Promise<boolean> {
  requireRoleAuthority(
    await rolesConferredBy(store, groupId, now),
    actorId,
    authority,
    await actorIdsOf(store, personId),
  )
  // Checked first, so statements in `also` (an audit entry) never run for nothing.
  const member = await store.db
    .select({ personId: groupMembers.personId })
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.personId, personId)))
  if (member.length === 0) return false
  const [removed] = await store.db.batch([
    store.db
      .delete(groupMembers)
      .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.personId, personId)))
      .returning({ personId: groupMembers.personId }),
    ...also,
  ])
  return removed.length > 0
}

/** Whether a team holds the safeguarding lead's role itself, now. */
async function holdsLeadRole(store: IdentityStore, groupId: string, now: number): Promise<boolean> {
  const rows = await store.db
    .select({ id: roleAssignments.id })
    .from(roleAssignments)
    .where(
      and(
        eq(roleAssignments.teamId, groupId),
        eq(roleAssignments.role, 'safeguarding_lead'),
        lte(roleAssignments.startsAt, now),
        or(isNull(roleAssignments.endsAt), gt(roleAssignments.endsAt, now)),
      ),
    )
    .limit(1)
  return rows.length > 0
}

/** The groups `groupId` sits directly inside, and those directly inside it, by id. */
export async function nestingOf(
  store: IdentityStore,
  groupId: string,
): Promise<{ parentIds: string[]; childIds: string[] }> {
  const rows = await store.db
    .select({ parentId: groupSubgroups.parentId, childId: groupSubgroups.childId })
    .from(groupSubgroups)
    .where(or(eq(groupSubgroups.parentId, groupId), eq(groupSubgroups.childId, groupId)))
  return {
    parentIds: rows.filter((row) => row.childId === groupId).map((row) => row.parentId),
    childIds: rows.filter((row) => row.parentId === groupId).map((row) => row.childId),
  }
}

/** Whether a group has any subgroups. */
export async function hasSubgroups(store: IdentityStore, groupId: string): Promise<boolean> {
  const rows = await store.db
    .select({ child: groupSubgroups.childId })
    .from(groupSubgroups)
    .where(eq(groupSubgroups.parentId, groupId))
    .limit(1)
  return rows.length > 0
}

/**
 * The groups above `groupId`, itself included: every group its members
 * count as being in.
 */
export async function groupAndAncestors(store: IdentityStore, groupId: string): Promise<string[]> {
  const rows = await store.db.all<{ id: string }>(sql`
    WITH RECURSIVE up(id) AS (
      SELECT ${groupId}
      UNION
      SELECT s.parent_id FROM group_subgroups s JOIN up ON s.child_id = up.id
    )
    SELECT id FROM up`)
  return rows.map((row) => row.id)
}

/**
 * Puts `childId` inside `parentId`. Refused if it would make a loop (the
 * parent is already inside the child, or they are the same group), and
 * nothing may go inside a team that holds the safeguarding lead's role:
 * only the safeguarding team's own members may hold it (ADR-0016).
 */
export async function nestGroup(
  store: IdentityStore,
  parentId: string,
  childId: string,
  actorId: string,
  authority: MembershipAuthority,
  now: number = nowSeconds(),
  also: BatchItem<'sqlite'>[] = [],
): Promise<void> {
  if (parentId === childId) throw new IdentityError('group_loop')
  const aboveParent = await groupAndAncestors(store, parentId)
  if (aboveParent.includes(childId)) throw new IdentityError('group_loop')
  for (const id of aboveParent) {
    if (await holdsLeadRole(store, id, now))
      throw new IdentityError('safeguarding_team_not_nestable')
  }
  // Everyone in the child would gain the parent's roles, so this is a role grant too.
  requireRoleAuthority(await rolesConferredBy(store, parentId, now), actorId, authority)
  // Already inside: nothing changes, so nothing is written, not even the audit entry (Nadia, #409).
  const [already] = await store.db
    .select({ childId: groupSubgroups.childId })
    .from(groupSubgroups)
    .where(and(eq(groupSubgroups.parentId, parentId), eq(groupSubgroups.childId, childId)))
    .limit(1)
  if (already) return
  await store.db.batch([
    store.db
      .insert(groupSubgroups)
      .values({ parentId, childId, addedAt: now, addedBy: actorId })
      .onConflictDoNothing(),
    ...also,
  ])
}

/** Takes `childId` out of `parentId`. Its members lose the parent's roles, so this is a role change. */
export async function unnestGroup(
  store: IdentityStore,
  parentId: string,
  childId: string,
  actorId: string,
  authority: MembershipAuthority,
  now: number = nowSeconds(),
  also: BatchItem<'sqlite'>[] = [],
): Promise<void> {
  requireRoleAuthority(await rolesConferredBy(store, parentId, now), actorId, authority)
  await store.db.batch([
    store.db
      .delete(groupSubgroups)
      .where(and(eq(groupSubgroups.parentId, parentId), eq(groupSubgroups.childId, childId))),
    ...also,
  ])
}

/**
 * Every group a person counts as being in: the ones they were added to,
 * and every group above those.
 */
export async function effectiveGroupIds(
  store: Pick<IdentityStore, 'db'>,
  personId: string,
): Promise<string[]> {
  const rows = await store.db.all<{ id: string }>(sql`
    WITH RECURSIVE up(id) AS (
      SELECT group_id FROM group_members WHERE person_id = ${personId}
      UNION
      SELECT s.parent_id FROM group_subgroups s JOIN up ON s.child_id = up.id
    )
    SELECT id FROM up`)
  return rows.map((row) => row.id)
}

/** Whether the person manages this group directly (managers of a parent don't manage its subgroups). */
export async function managesGroup(
  store: IdentityStore,
  personId: string,
  groupId: string,
): Promise<boolean> {
  const rows = await store.db
    .select({ role: groupMembers.role })
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.personId, personId)))
  return rows[0]?.role === 'manager'
}
