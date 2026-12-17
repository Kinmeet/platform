/**
 * Who holds which P4 role (ADR-0016, plan 5.4).
 *
 * A role is held by a person, or by a team so that it moves with team
 * membership (#177). Some roles act in one local group only (an organiser
 * of Leeds): those need a scope, and the rest must not have one.
 *
 * Routes never check role names. The actor's grants are turned into
 * permissions by `shared/auth/permissions.ts`, as for people who sign in
 * through Kinmeet mail.
 */
import type { BatchItem } from 'drizzle-orm/batch'
import { and, eq, gt, inArray, isNull, lte, or } from 'drizzle-orm'
import { managedOnly, p4Roles, type P4Role } from '../../shared/privacy/roles'
import { groupMembers, people, roleAssignments, type PersonKind } from '../db/schema/identity'
import { effectiveGroupIds, getGroup, hasSubgroups } from './groups'
import { groupScopedRoles, requireTwoPeople, SAFEGUARDING_TEAM_SLUG, twoPersonRoles } from './rules'
import { actorIdsOf, getPerson } from './people'
import { IdentityError, nowSeconds, type IdentityStore } from './store'

export { groupScopedRoles, ownEmailRoles, SAFEGUARDING_TEAM_SLUG, twoPersonRoles } from './rules'
export { managedOnly }

export interface Grant {
  role: P4Role
  /** The local group the role acts in, or null for the whole network. */
  groupId: string | null
}

const known: ReadonlySet<string> = new Set(p4Roles)

export function isP4Role(value: string): value is P4Role {
  return known.has(value)
}

/**
 * Whether a person of this kind may hold the role at all: an own-email
 * account holds only `helper` (plan 5.4). Granting refuses anything else,
 * and `activeGrants` drops it even if it arrives through a team.
 */
export function canHold(kind: PersonKind, role: P4Role): boolean {
  return kind === 'managed' || !managedOnly(role)
}

async function checkScope(
  store: IdentityStore,
  role: P4Role,
  scopeGroupId: string | null,
): Promise<void> {
  if (groupScopedRoles.has(role)) {
    if (scopeGroupId === null) throw new IdentityError('role_needs_scope')
    const group = await getGroup(store, scopeGroupId)
    if (!group) throw new IdentityError('group_not_found')
    if (group.kind !== 'local_group') throw new IdentityError('not_a_local_group')
  } else if (scopeGroupId !== null) {
    throw new IdentityError('role_scope_not_allowed')
  }
}

export interface GrantInput {
  role: string
  scopeGroupId?: string | null
  /** For a role that ends on a known date, such as a fixed term. */
  endsAt?: number | null
  /** A second person who confirmed with a fresh passkey; needed for two-person roles. */
  confirmedBy?: string | null
  /** A reference to the board's approval, for roles that need one (F4, #230). */
  approvalRef?: string | null
}

/**
 * Statements to run in the same batch as a change, such as its audit entry,
 * so the change and its record commit together or not at all (#230).
 */
export type AlsoRun = BatchItem<'sqlite'>[]

/**
 * Gives a person a role. The caller has checked the actor may grant it.
 * `also` gives statements, such as the audit entry for the new assignment
 * id, that commit in the same batch.
 */
export async function grantRoleToPerson(
  store: IdentityStore,
  personId: string,
  input: GrantInput,
  actorId: string,
  now: number = nowSeconds(),
  also: (assignmentId: string) => AlsoRun = () => [],
): Promise<string> {
  if (!isP4Role(input.role)) throw new IdentityError('role_unknown')
  const person = await getPerson(store, personId)
  if (!person) throw new IdentityError('person_not_found')
  if (person.status === 'closed') throw new IdentityError('person_closed')
  if (!canHold(person.kind, input.role)) throw new IdentityError('role_not_for_own_email')
  requireTwoPeople([input.role], actorId, input, await actorIdsOf(store, personId))
  const scope = input.scopeGroupId ?? null
  await checkScope(store, input.role, scope)
  const id = crypto.randomUUID()
  await store.db.batch([
    store.db.insert(roleAssignments).values({
      id,
      personId,
      role: input.role,
      scopeGroupId: scope,
      startsAt: now,
      endsAt: input.endsAt ?? null,
      grantedBy: actorId,
      approvalRef: input.approvalRef ?? null,
    }),
    ...also(id),
  ])
  return id
}

/** Gives a team a role, so everyone in the team (and its subgroups) holds it while they are in it. */
export async function grantRoleToTeam(
  store: IdentityStore,
  teamId: string,
  input: GrantInput,
  actorId: string,
  now: number = nowSeconds(),
): Promise<string> {
  if (!isP4Role(input.role)) throw new IdentityError('role_unknown')
  const team = await getGroup(store, teamId)
  if (!team) throw new IdentityError('group_not_found')
  if (team.kind !== 'team') throw new IdentityError('not_a_team')
  if (input.role === 'safeguarding_lead') {
    if (team.slug !== SAFEGUARDING_TEAM_SLUG) throw new IdentityError('role_team_not_allowed')
    // Members of a subgroup would hold it too; only the team's own members may.
    if (await hasSubgroups(store, teamId)) throw new IdentityError('safeguarding_team_not_nestable')
  }
  requireTwoPeople([input.role], actorId, input)
  const scope = input.scopeGroupId ?? null
  await checkScope(store, input.role, scope)
  const id = crypto.randomUUID()
  await store.db.insert(roleAssignments).values({
    id,
    teamId,
    role: input.role,
    scopeGroupId: scope,
    startsAt: now,
    endsAt: input.endsAt ?? null,
    grantedBy: actorId,
  })
  return id
}

/**
 * Ends one assignment now. The caller ends affected sessions' roles in the
 * same request. Ending a two-person role needs `confirmedBy`.
 */
export async function endRole(
  store: IdentityStore,
  assignmentId: string,
  actorId: string,
  now: number = nowSeconds(),
  confirmation: { confirmedBy?: string | null } = {},
  also: AlsoRun = [],
): Promise<void> {
  const [assignment] = await store.db
    .select({ role: roleAssignments.role, personId: roleAssignments.personId })
    .from(roleAssignments)
    .where(
      and(
        eq(roleAssignments.id, assignmentId),
        or(isNull(roleAssignments.endsAt), gt(roleAssignments.endsAt, now)),
      ),
    )
  if (!assignment) throw new IdentityError('assignment_not_found')
  if (isP4Role(assignment.role)) {
    const subject = assignment.personId ? await actorIdsOf(store, assignment.personId) : []
    requireTwoPeople([assignment.role], actorId, confirmation, subject)
  }
  const [ended] = await store.db.batch([
    store.db
      .update(roleAssignments)
      .set({ endsAt: now, endedBy: actorId })
      .where(
        and(
          eq(roleAssignments.id, assignmentId),
          or(isNull(roleAssignments.endsAt), gt(roleAssignments.endsAt, now)),
        ),
      )
      .returning({ id: roleAssignments.id }),
    ...also,
  ])
  if (ended.length === 0) throw new IdentityError('assignment_not_found')
}

/**
 * The statement that ends every role a person holds directly, after the
 * two-people check, to run in a batch with closing the account (#230).
 * Wrapped in an object, because awaiting a query builder would run it.
 */
export async function endAllRolesStatement(
  store: IdentityStore,
  personId: string,
  actorId: string,
  now: number = nowSeconds(),
  confirmation: { confirmedBy?: string | null } = {},
) {
  const held = await store.db
    .select({ role: roleAssignments.role })
    .from(roleAssignments)
    .where(
      and(
        eq(roleAssignments.personId, personId),
        or(isNull(roleAssignments.endsAt), gt(roleAssignments.endsAt, now)),
      ),
    )
  requireTwoPeople(
    held.map((row) => row.role).filter(isP4Role),
    actorId,
    confirmation,
    await actorIdsOf(store, personId),
  )
  return {
    statement: store.db
      .update(roleAssignments)
      .set({ endsAt: now, endedBy: actorId })
      .where(
        and(
          eq(roleAssignments.personId, personId),
          or(isNull(roleAssignments.endsAt), gt(roleAssignments.endsAt, now)),
        ),
      )
      .returning({ id: roleAssignments.id }),
  }
}

/**
 * Ends every role a person holds directly, when they leave (plan 5.5). If
 * one of them is a two-person role, a second person must confirm, as for
 * ending it on its own.
 */
export async function endAllRoles(
  store: IdentityStore,
  personId: string,
  actorId: string,
  now: number = nowSeconds(),
  confirmation: { confirmedBy?: string | null } = {},
): Promise<number> {
  const { statement } = await endAllRolesStatement(store, personId, actorId, now, confirmation)
  return (await statement).length
}

function current(now: number) {
  return and(
    lte(roleAssignments.startsAt, now),
    or(isNull(roleAssignments.endsAt), gt(roleAssignments.endsAt, now)),
  )
}

/**
 * The roles a person holds now: their own, and every role held by a team
 * they count as being in. Nobody who can't sign in holds anything, and an
 * own-email account never holds a role meant for managed accounts, even
 * through a team.
 */
export async function activeGrants(
  store: Pick<IdentityStore, 'db'>,
  personId: string,
  now: number = nowSeconds(),
): Promise<Grant[]> {
  const person = await store.db
    .select({ kind: people.kind, status: people.status })
    .from(people)
    .where(eq(people.id, personId))
    .limit(1)
  const row = person[0]
  if (!row || (row.status !== 'active' && row.status !== 'invited')) return []

  const teams = await effectiveGroupIds(store, personId)
  const direct = new Set(
    (
      await store.db
        .select({ groupId: groupMembers.groupId })
        .from(groupMembers)
        .where(eq(groupMembers.personId, personId))
    ).map((membership) => membership.groupId),
  )
  const holder =
    teams.length > 0
      ? or(eq(roleAssignments.personId, personId), inArray(roleAssignments.teamId, teams))
      : eq(roleAssignments.personId, personId)
  const rows = await store.db
    .select({
      role: roleAssignments.role,
      groupId: roleAssignments.scopeGroupId,
      teamId: roleAssignments.teamId,
    })
    .from(roleAssignments)
    .where(and(holder, current(now)))

  const seen = new Set<string>()
  const grants: Grant[] = []
  for (const { role, groupId, teamId } of rows) {
    if (!isP4Role(role) || !canHold(row.kind, role)) continue
    // A two-person role held by a team reaches only that team's own members,
    // never members of a group nested inside it (ADR-0016).
    if (teamId !== null && twoPersonRoles.has(role) && !direct.has(teamId)) continue
    const key = `${role}:${groupId ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    grants.push({ role, groupId })
  }
  return grants.sort(
    (a, b) =>
      p4Roles.indexOf(a.role) - p4Roles.indexOf(b.role) ||
      (a.groupId ?? '').localeCompare(b.groupId ?? ''),
  )
}

/** The roles that apply across the whole network, for `permissionsFor()`. */
export function unscopedRoles(grants: readonly Grant[]): P4Role[] {
  return [...new Set(grants.filter((grant) => grant.groupId === null).map((grant) => grant.role))]
}
