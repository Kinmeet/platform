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
import { and, eq, gt, inArray, isNull, lte, or } from 'drizzle-orm'
import { p4Roles, type P4Role } from '../../shared/privacy/roles'
import { people, roleAssignments, type PersonKind } from '../db/schema/identity'
import { effectiveGroupIds, getGroup } from './groups'
import { getPerson } from './people'
import { IdentityError, nowSeconds, type IdentityStore } from './store'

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

/** Only this team may hold the safeguarding lead's role as a team (#177 point 4). */
export const SAFEGUARDING_TEAM_SLUG = 'safeguarding'

export interface Grant {
  role: P4Role
  /** The local group the role acts in, or null for the whole network. */
  groupId: string | null
}

const known: ReadonlySet<string> = new Set(p4Roles)

export function isP4Role(value: string): value is P4Role {
  return known.has(value)
}

/** Whether a person of this kind may hold the role at all. */
export function canHold(kind: PersonKind, role: P4Role): boolean {
  return kind === 'managed' || ownEmailRoles.has(role)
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
}

/** Gives a person a role. The caller has checked the actor may grant it. */
export async function grantRoleToPerson(
  store: IdentityStore,
  personId: string,
  input: GrantInput,
  actorId: string,
  now: number = nowSeconds(),
): Promise<string> {
  if (!isP4Role(input.role)) throw new IdentityError('role_unknown')
  const person = await getPerson(store, personId)
  if (!person) throw new IdentityError('person_not_found')
  if (person.status === 'closed') throw new IdentityError('person_closed')
  if (!canHold(person.kind, input.role)) throw new IdentityError('role_not_for_own_email')
  const scope = input.scopeGroupId ?? null
  await checkScope(store, input.role, scope)
  const id = crypto.randomUUID()
  await store.db.insert(roleAssignments).values({
    id,
    personId,
    role: input.role,
    scopeGroupId: scope,
    startsAt: now,
    endsAt: input.endsAt ?? null,
    grantedBy: actorId,
  })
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
  if (input.role === 'safeguarding_lead' && team.slug !== SAFEGUARDING_TEAM_SLUG) {
    throw new IdentityError('role_team_not_allowed')
  }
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

/** Ends one assignment now. The caller ends affected sessions' roles in the same request. */
export async function endRole(
  store: IdentityStore,
  assignmentId: string,
  actorId: string,
  now: number = nowSeconds(),
): Promise<void> {
  const ended = await store.db
    .update(roleAssignments)
    .set({ endsAt: now, endedBy: actorId })
    .where(
      and(
        eq(roleAssignments.id, assignmentId),
        or(isNull(roleAssignments.endsAt), gt(roleAssignments.endsAt, now)),
      ),
    )
    .returning({ id: roleAssignments.id })
  if (ended.length === 0) throw new IdentityError('assignment_not_found')
}

/** Ends every role a person holds directly, when they leave (plan 5.5). */
export async function endAllRoles(
  store: IdentityStore,
  personId: string,
  actorId: string,
  now: number = nowSeconds(),
): Promise<number> {
  const ended = await store.db
    .update(roleAssignments)
    .set({ endsAt: now, endedBy: actorId })
    .where(
      and(
        eq(roleAssignments.personId, personId),
        or(isNull(roleAssignments.endsAt), gt(roleAssignments.endsAt, now)),
      ),
    )
    .returning({ id: roleAssignments.id })
  return ended.length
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
  store: IdentityStore,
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
  const holder =
    teams.length > 0
      ? or(eq(roleAssignments.personId, personId), inArray(roleAssignments.teamId, teams))
      : eq(roleAssignments.personId, personId)
  const rows = await store.db
    .select({ role: roleAssignments.role, groupId: roleAssignments.scopeGroupId })
    .from(roleAssignments)
    .where(and(holder, current(now)))

  const seen = new Set<string>()
  const grants: Grant[] = []
  for (const { role, groupId } of rows) {
    if (!isP4Role(role) || !canHold(row.kind, role)) continue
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
