/**
 * People, their roles and their groups (ADR-0016, #230; plan 5.3).
 *
 * The platform's own record of everyone who signs in. Migration
 * `0015_identity_people.sql` creates these tables; this file describes them
 * for Drizzle (ADR-0017), and a test checks the two match.
 *
 * Personal fields are sealed in the standard tier (plan 22, ADR-0015) and
 * stored as `e1.v<n>.…` text: the community name and the sign-in address.
 * The address also has a blind index, so a sign-in can find its row without
 * opening every row. Everything else is an id, a role id, a status or a time
 * (Unix seconds).
 */
import { sql } from 'drizzle-orm'
import { check, index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const personKinds = ['managed', 'own_email'] as const
export type PersonKind = (typeof personKinds)[number]

export const personStatuses = ['invited', 'active', 'suspended', 'closed'] as const
export type PersonStatus = (typeof personStatuses)[number]

export const groupKinds = ['local_group', 'team'] as const
export type GroupKind = (typeof groupKinds)[number]

export const memberRoles = ['member', 'manager'] as const
export type MemberRole = (typeof memberRoles)[number]

export const people = sqliteTable(
  'people',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: personKinds }).notNull(),
    /** The Kinmeet mail account's `sub`, while managed accounts sign in through mail (ADR-0012). */
    oidcSub: text('oidc_sub').unique(),
    /** The name they go by in the community, sealed. Never a legal name. */
    callNameSealed: text('call_name_sealed').notNull(),
    /** The address they sign in with, sealed: `name@` for managed accounts, their own for helpers. */
    loginEmailSealed: text('login_email_sealed').notNull(),
    /** `blindIndex('login_email', normaliseAddress(address))`. */
    loginEmailBidx: text('login_email_bidx').notNull().unique(),
    /** `sample` for `sample@`; managed accounts only. Not personal beyond the community name. */
    mailboxLocal: text('mailbox_local').unique(),
    status: text('status', { enum: personStatuses }).notNull(),
    createdAt: integer('created_at').notNull(),
    createdBy: text('created_by').notNull(),
    lastSignInAt: integer('last_sign_in_at'),
    suspendedAt: integer('suspended_at'),
    closedAt: integer('closed_at'),
    /** Set when a recovery link replaced their passkeys; cleared once they see the notice (#232). */
    recoveryNoticeAt: integer('recovery_notice_at'),
    /** The P3 row (ADR-0016): always `accounts`. */
    purpose: text('purpose', { enum: ['accounts'] })
      .notNull()
      .default('accounts'),
    /** Every row has one from the start (privacy rule); see server/identity/retention.ts. */
    deleteAfter: integer('delete_after').notNull(),
  },
  (table) => [
    check(
      'people_mailbox_only_managed',
      sql`(${table.kind} = 'managed') = (${table.mailboxLocal} IS NOT NULL)`,
    ),
    check(
      'people_closed_has_date',
      sql`(${table.status} = 'closed') = (${table.closedAt} IS NOT NULL)`,
    ),
    index('people_delete_after').on(table.deleteAfter),
  ],
)

export const groups = sqliteTable(
  'groups',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: groupKinds }).notNull(),
    /** Short, lower-case and stable: `leeds`, `central-team`. Used in addresses and links. */
    slug: text('slug').notNull().unique(),
    /** A local group's or team's public name; never a person's. */
    name: text('name').notNull(),
    createdAt: integer('created_at').notNull(),
    createdBy: text('created_by').notNull(),
  },
  (table) => [
    check(
      'groups_slug_shape',
      sql`${table.slug} GLOB '[a-z0-9]*' AND ${table.slug} NOT GLOB '*[^a-z0-9-]*'`,
    ),
  ],
)

export const groupMembers = sqliteTable(
  'group_members',
  {
    groupId: text('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    personId: text('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    role: text('role', { enum: memberRoles }).notNull(),
    addedAt: integer('added_at').notNull(),
    addedBy: text('added_by').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.groupId, table.personId] }),
    index('group_members_person').on(table.personId),
  ],
)

/** Nesting: everyone in `child` also counts as being in `parent` (Leeds inside all group volunteers). */
export const groupSubgroups = sqliteTable(
  'group_subgroups',
  {
    parentId: text('parent_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    childId: text('child_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    addedAt: integer('added_at').notNull(),
    addedBy: text('added_by').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.parentId, table.childId] }),
    check('group_subgroups_not_self', sql`${table.parentId} <> ${table.childId}`),
    index('group_subgroups_child').on(table.childId),
  ],
)

/**
 * A P4 role held by a person, or by a team so it moves with membership
 * (#177). A role may be limited to one local group (`scope_group_id`): an
 * organiser of Leeds acts in Leeds only. Rows are never deleted while the
 * person exists; ending a role sets `ends_at`, so the table is the history.
 */
export const roleAssignments = sqliteTable(
  'role_assignments',
  {
    id: text('id').primaryKey(),
    personId: text('person_id').references(() => people.id, { onDelete: 'cascade' }),
    teamId: text('team_id').references(() => groups.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    scopeGroupId: text('scope_group_id').references(() => groups.id, { onDelete: 'cascade' }),
    startsAt: integer('starts_at').notNull(),
    endsAt: integer('ends_at'),
    grantedBy: text('granted_by').notNull(),
    endedBy: text('ended_by'),
    /** A reference to the board's approval, for roles that need one (F4, #230). */
    approvalRef: text('approval_ref'),
  },
  (table) => [
    check(
      'role_assignments_one_holder',
      sql`(${table.personId} IS NULL) <> (${table.teamId} IS NULL)`,
    ),
    check(
      'role_assignments_ends_after_start',
      sql`${table.endsAt} IS NULL OR ${table.endsAt} >= ${table.startsAt}`,
    ),
    check(
      'role_assignments_helper_scoped',
      sql`${table.role} <> 'helper' OR ${table.scopeGroupId} IS NOT NULL`,
    ),
    index('role_assignments_person').on(table.personId),
    index('role_assignments_team').on(table.teamId),
  ],
)

export type Person = typeof people.$inferSelect
export type Group = typeof groups.$inferSelect
export type RoleAssignment = typeof roleAssignments.$inferSelect
