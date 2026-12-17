/**
 * What the people and groups admin routes share (#230 part 2, ADR-0016
 * "Who may do what").
 *
 * - **Fail closed:** no database or no standard-tier keys answer 503.
 * - **Strict bodies:** each route checks its body with zod; anything else is
 *   a 400 with a code.
 * - **Identity errors become codes,** never values, with a status the page
 *   can act on.
 * - **Every action is audited** by opaque id (`audit`), never a name or an
 *   address.
 * - **Nobody acts on their own account** (`refuseSelf`): suspending,
 *   closing, granting or ending roles, or issuing an enrolment link for
 *   yourself is refused.
 */
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import type { H3Event } from 'h3'
import { createError, getRequestURL, getRouterParam, readBody } from 'h3'
import type { z } from 'zod'
import { permissionsFor } from '../../../shared/auth/permissions'
import { groupScopedRoles, type P4Role } from '../../../shared/privacy/roles'
import {
  groupMembers,
  groupSubgroups,
  groups,
  people,
  roleAssignments,
  type Person,
} from '../../db/schema/identity'
import { effectiveGroupIds } from '../../identity/groups'
import { listPasskeys } from '../../identity/passkeys/passkeys'
import { actorIdsOf, findPersonByOidcSub, readPerson } from '../../identity/people'
import { activeGrants, isP4Role } from '../../identity/roles'
import { requireTwoPeople } from '../../identity/rules'
import {
  IdentityError,
  identityStoreFromEnv,
  nowSeconds,
  type IdentityStore,
} from '../../identity/store'
import type { Actor } from '../auth/actor'
import { authEnv, type AuthEnv } from '../auth/config'
import { auditLogDeleteAfter } from '../retention'

export type PeopleAuditAction =
  | 'view_people'
  | 'view_person'
  | 'invite_person'
  | 'suspend_person'
  | 'reinstate_person'
  | 'close_person'
  | 'issue_enrolment_link'
  | 'grant_role'
  | 'end_role'
  | 'create_group'
  | 'view_group'
  | 'set_group_member'
  | 'remove_group_member'
  | 'rename_group'
  | 'nest_group'
  | 'unnest_group'
  | 'link_mail_account'

const tableFor: Record<PeopleAuditAction, string> = {
  view_people: 'people',
  view_person: 'people',
  invite_person: 'people',
  suspend_person: 'people',
  reinstate_person: 'people',
  close_person: 'people',
  issue_enrolment_link: 'people',
  grant_role: 'role_assignments',
  end_role: 'role_assignments',
  create_group: 'groups',
  view_group: 'groups',
  set_group_member: 'group_members',
  remove_group_member: 'group_members',
  rename_group: 'groups',
  nest_group: 'group_subgroups',
  unnest_group: 'group_subgroups',
  link_mail_account: 'people',
}

function refuse(statusCode: number, error: string, extra: Record<string, unknown> = {}): never {
  throw createError({ statusCode, data: { ok: false, error, ...extra } })
}

export interface PeopleContext {
  store: IdentityStore
  db: D1Database
  env: AuthEnv
}

/** The identity store for this request, or a 503 when it is not set up (fail closed). */
export async function peopleContext(event: H3Event): Promise<PeopleContext> {
  const env = authEnv(event)
  const store = await identityStoreFromEnv(env)
  if (!store || !env.DB) {
    console.error(JSON.stringify({ code: 'identity_not_configured' }))
    refuse(503, 'unavailable')
  }
  return { store, db: env.DB, env }
}

/**
 * `audit_log` as Drizzle sees it, so an entry can join the change it
 * records in one batch (#230). Its rules (append-only, which actions) stay
 * in the migrations.
 */
export const auditLog = sqliteTable('audit_log', {
  id: text('id').primaryKey(),
  at: integer('at').notNull(),
  actor: text('actor').notNull(),
  action: text('action').notNull(),
  targetTable: text('target_table').notNull(),
  targetId: text('target_id'),
  deleteAfter: integer('delete_after').notNull(),
})

/**
 * One audit entry, as a statement to run in the same batch as the change it
 * records, so neither commits without the other. `targetId` is an opaque id,
 * or null for the list of people only.
 */
export function auditEntry(
  store: IdentityStore,
  actor: Pick<Actor, 'id'>,
  action: PeopleAuditAction,
  targetId: string | null,
  now: number = nowSeconds(),
) {
  return store.db.insert(auditLog).values({
    id: crypto.randomUUID(),
    at: now,
    actor: actor.id,
    action,
    targetTable: tableFor[action],
    targetId,
    deleteAfter: auditLogDeleteAfter(now),
  })
}

/**
 * The `link_mail_account` entry, written only if the person is now linked to
 * this mail account. Run it after the link in the same batch: when the link
 * matched no row (someone else linked it first), no entry is written.
 */
export function linkAuditEntry(
  store: IdentityStore,
  actor: Pick<Actor, 'id'>,
  personId: string,
  sub: string,
  now: number = nowSeconds(),
) {
  return store.db.insert(auditLog).select(
    store.db
      .select({
        id: sql<string>`${crypto.randomUUID()}`.as('id'),
        at: sql<number>`${now}`.as('at'),
        actor: sql<string>`${actor.id}`.as('actor'),
        action: sql<string>`${'link_mail_account'}`.as('action'),
        targetTable: sql<string>`${tableFor.link_mail_account}`.as('target_table'),
        targetId: sql<string>`${personId}`.as('target_id'),
        deleteAfter: sql<number>`${auditLogDeleteAfter(now)}`.as('delete_after'),
      })
      .from(people)
      .where(and(eq(people.id, personId), eq(people.oidcSub, sub))),
  )
}

/** Writes one audit entry on its own, for a read: it is written before anything is read. */
export async function audit(
  store: IdentityStore,
  actor: Pick<Actor, 'id'>,
  action: PeopleAuditAction,
  targetId: string | null,
  now: number = nowSeconds(),
): Promise<void> {
  await auditEntry(store, actor, action, targetId, now)
}

/** A route parameter that looks like one of our ids, or a 404. */
export function idParam(event: H3Event, name: string): string {
  const value = getRouterParam(event, name) ?? ''
  if (!/^[0-9a-f-]{36}$/.test(value)) refuse(404, 'not_found')
  return value
}

/** The body, checked with `schema`, or a 400 `invalid`. */
export async function checkedBody<T extends z.ZodType>(
  event: H3Event,
  schema: T,
): Promise<z.infer<T>> {
  let raw: unknown
  try {
    raw = await readBody(event)
  } catch {
    refuse(400, 'invalid')
  }
  const parsed = schema.safeParse(raw ?? {})
  if (!parsed.success) refuse(400, 'invalid')
  return parsed.data
}

const statusFor: Partial<Record<IdentityError['code'], number>> = {
  person_not_found: 404,
  group_not_found: 404,
  assignment_not_found: 404,
  address_taken: 409,
  mailbox_taken: 409,
  group_slug_taken: 409,
  person_closed: 409,
  cannot_sign_in: 409,
  two_people_required: 403,
  own_role_change: 403,
  membership_is_role_grant: 403,
  group_loop: 409,
  safeguarding_team_not_nestable: 409,
}

/**
 * Runs an identity call, turning its errors into a refusal with a code.
 * Anything else is rethrown, so it is logged as a 500 with no detail.
 */
export async function identityCall<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof IdentityError) {
      const code = error.code === 'person_not_found' ? 'not_found' : error.code
      refuse(statusFor[error.code] ?? 400, code)
    }
    throw error
  }
}

/** Refuses an action on the actor's own account. */
export async function refuseSelf(
  store: IdentityStore,
  actor: Actor,
  personId: string,
): Promise<void> {
  if (actor.personId === personId) refuse(403, 'own_account')
  if ((await actorIdsOf(store, personId)).includes(actor.id)) refuse(403, 'own_account')
}

/**
 * Refuses one person acting on someone who holds a two-person role (the
 * safeguarding lead or deputy), whether they hold it directly or through a
 * team such as `safeguarding` (ADR-0016; Nadia, #356). Every route that acts
 * on a person calls this, not only the ones that end that role, because
 * `endAllRoles` and `endRole` see direct assignments only.
 */
export async function refuseTwoPersonSubject(
  store: IdentityStore,
  actor: Actor,
  personId: string,
  now: number,
): Promise<void> {
  const roles = (await activeGrants(store, personId, now)).map((grant) => grant.role)
  await identityCall(async () => requireTwoPeople(roles, actor.id, { confirmedBy: null }))
}

/**
 * Refuses putting a group the actor counts as being in inside a team that
 * gives roles, or taking it out of one: that would change the actor's own
 * roles, as adding themselves to such a team would (#395).
 */
export async function refuseOwnGroup(
  store: IdentityStore,
  actor: Actor,
  groupId: string,
): Promise<void> {
  // A platform session names its person; a Kinmeet mail session is matched by its subject.
  const self =
    actor.personId ??
    (actor.id.startsWith('mail:')
      ? ((await findPersonByOidcSub(store, actor.id.slice('mail:'.length)))?.id ?? null)
      : null)
  if (self && (await effectiveGroupIds(store, self)).includes(groupId)) refuse(403, 'own_account')
}

/** A 404 with the code `not_found`. */
export function notFound(): never {
  refuse(404, 'not_found')
}

/** A refusal with an identity error's code, for a check a route makes itself. */
export function identityRefusal(code: 'person_closed'): never {
  refuse(statusFor[code] ?? 400, code)
}

/** A step-up refusal, as `requirePermission` gives one. */
export function stepUpRequired(): never {
  refuse(403, 'step_up_required', { confirm: '/api/auth/sign-in?confirm=1' })
}

export interface RoleHeld {
  /** The assignment's id, to end it. */
  id: string
  role: P4Role
  groupId: string | null
  /** The reference to the board's approval (F4), for roles that need one. */
  approvalRef: string | null
}

export interface MembershipHeld {
  groupId: string
  role: 'member' | 'manager'
}

/**
 * What an admin sees of a person: their community name, never an own-email
 * address. A managed account's `name@` mailbox is shown, since it is their
 * community address.
 */
export interface PersonSummary {
  id: string
  kind: Person['kind']
  callName: string
  mailbox: string | null
  status: Person['status']
  createdAt: number
  lastSignInAt: number | null
  roles: RoleHeld[]
  groups: MembershipHeld[]
}

/** The roles each person holds directly now, with the assignment ids. */
async function directRoles(
  store: IdentityStore,
  personIds: string[],
  now: number,
): Promise<Map<string, RoleHeld[]>> {
  const result = new Map<string, RoleHeld[]>()
  if (personIds.length === 0) return result
  const rows = await store.db
    .select({
      id: roleAssignments.id,
      personId: roleAssignments.personId,
      role: roleAssignments.role,
      groupId: roleAssignments.scopeGroupId,
      approvalRef: roleAssignments.approvalRef,
    })
    .from(roleAssignments)
    .where(
      and(
        inArray(roleAssignments.personId, personIds),
        or(isNull(roleAssignments.endsAt), gt(roleAssignments.endsAt, now)),
      ),
    )
  for (const row of rows) {
    if (!row.personId || !isP4Role(row.role)) continue
    const list = result.get(row.personId) ?? []
    list.push({ id: row.id, role: row.role, groupId: row.groupId, approvalRef: row.approvalRef })
    result.set(row.personId, list)
  }
  return result
}

async function memberships(
  store: IdentityStore,
  personIds: string[],
): Promise<Map<string, MembershipHeld[]>> {
  const result = new Map<string, MembershipHeld[]>()
  if (personIds.length === 0) return result
  const rows = await store.db
    .select({
      personId: groupMembers.personId,
      groupId: groupMembers.groupId,
      role: groupMembers.role,
    })
    .from(groupMembers)
    .where(inArray(groupMembers.personId, personIds))
  for (const row of rows) {
    const list = result.get(row.personId) ?? []
    list.push({ groupId: row.groupId, role: row.role })
    result.set(row.personId, list)
  }
  return result
}

/** Summaries for these rows, in the order given. Opens each community name. */
export async function summarise(
  store: IdentityStore,
  rows: Person[],
  now: number = nowSeconds(),
): Promise<PersonSummary[]> {
  const ids = rows.map((row) => row.id)
  // D1 limits bound parameters per query, so look up in slices.
  const roles = new Map<string, RoleHeld[]>()
  const groupsOf = new Map<string, MembershipHeld[]>()
  for (let start = 0; start < ids.length; start += 50) {
    const slice = ids.slice(start, start + 50)
    for (const [id, list] of await directRoles(store, slice, now)) roles.set(id, list)
    for (const [id, list] of await memberships(store, slice)) groupsOf.set(id, list)
  }
  return Promise.all(
    rows.map(async (row) => {
      const open = await readPerson(store, row)
      return {
        id: row.id,
        kind: row.kind,
        callName: open.callName,
        mailbox: row.mailboxLocal,
        status: row.status,
        createdAt: row.createdAt,
        lastSignInAt: row.lastSignInAt,
        roles: roles.get(row.id) ?? [],
        groups: groupsOf.get(row.id) ?? [],
      }
    }),
  )
}

export interface GroupSummary {
  id: string
  kind: 'local_group' | 'team'
  slug: string
  name: string
}

/** Every group and team, by name. Group names are never a person's. */
export async function listGroups(store: IdentityStore): Promise<GroupSummary[]> {
  const rows = await store.db
    .select({ id: groups.id, kind: groups.kind, slug: groups.slug, name: groups.name })
    .from(groups)
  return rows.sort((a, b) => a.name.localeCompare(b.name, 'en-GB'))
}

export interface GroupOverview extends GroupSummary {
  /** The groups it sits inside, by id. */
  parentIds: string[]
  /** How many people are in it directly. */
  memberCount: number
  /** How many of them manage it. */
  managerCount: number
}

/**
 * Every group and team with what the groups page lists beside it: where it
 * sits and how many people and managers it has (#395). Counts only, never
 * who, so reading it isn't audited.
 */
export async function listGroupOverview(store: IdentityStore): Promise<GroupOverview[]> {
  const [all, counts, links] = await Promise.all([
    listGroups(store),
    store.db
      .select({
        groupId: groupMembers.groupId,
        members: sql<number>`count(*)`,
        managers: sql<number>`sum(case when ${groupMembers.role} = 'manager' then 1 else 0 end)`,
      })
      .from(groupMembers)
      .groupBy(groupMembers.groupId),
    store.db
      .select({ parentId: groupSubgroups.parentId, childId: groupSubgroups.childId })
      .from(groupSubgroups),
  ])
  const countOf = new Map(counts.map((row) => [row.groupId, row]))
  return all.map((group) => ({
    ...group,
    parentIds: links.filter((link) => link.childId === group.id).map((link) => link.parentId),
    memberCount: Number(countOf.get(group.id)?.members ?? 0),
    managerCount: Number(countOf.get(group.id)?.managers ?? 0),
  }))
}

/** Whether a managed person already has a passkey, so a new link is a recovery. */
export async function hasPasskey(store: IdentityStore, personId: string): Promise<boolean> {
  return (await listPasskeys(store, personId)).length > 0
}

/** The enrolment page for a token. The token goes after `#`, so no server log ever sees it. */
export function enrolmentUrl(env: AuthEnv, event: H3Event, token: string): string {
  const origin = env.SITE_ORIGIN || getRequestURL(event).origin
  return `${origin}/passkey/enrol#${token}`
}

/**
 * Refuses a grant of a network-wide role whose permissions the granter does
 * not hold themselves, so nobody can make an account more powerful than
 * their own (#230, the Security Reviewer). Roles that act in one local group
 * carry only group-level permissions and are not compared.
 */
export function requireHoldsRoles(actor: Actor, roles: readonly P4Role[]): void {
  for (const role of roles) {
    if (groupScopedRoles.has(role)) continue
    for (const permission of permissionsFor([role])) {
      if (!actor.permissions.has(permission)) refuse(403, 'role_beyond_granter')
    }
  }
}
