import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types'
import { RESERVED_SLUGS } from '../../shared/forms/settings'
import { purposes, type PurposeId } from '../../shared/privacy/purposes'
import {
  ROLE_SLUG_PATTERN,
  ROLE_SOURCE_LOCALE,
  ROLE_STATUSES,
  blankRoleText,
  listedRoleOf,
  openRoleOf,
  roleProblems,
  type ListedRole,
  type OpenRole,
  type RoleProblem,
  type RoleStatus,
  type VolunteerRole,
} from '../../shared/volunteer-roles'
import { roleContentSchema, roleTextSchema } from '../../shared/volunteer-roles-schema'
import { logFormCode } from '../utils/forms/handler'
import { auditLogDeleteAfter, nowSeconds } from '../utils/retention'

/**
 * Volunteer roles in D1 (ADR-0020). Each function does one thing in one batch, with its audit
 * entry in the same batch, written only if the change happened. Nothing here checks permissions:
 * the routes do that first, and `changesLiveSite` tells them when a change needs the publishing
 * permission as well as the editing one.
 */

interface RoleRow {
  id: string
  slug: string
  status: RoleStatus
  position: number
  revision: number
  content: string
}

const COLUMNS = `id, slug, status, position, revision, content`
const ORDER = `ORDER BY position, slug`

/**
 * A stored role, read back and checked again. A row that no longer parses (changed outside the
 * app, or by older code) is left out and logged by code, so a broken role is never shown.
 */
function toRole(row: RoleRow): VolunteerRole | null {
  let parsed
  try {
    parsed = roleContentSchema.safeParse(JSON.parse(row.content))
  } catch {
    parsed = null
  }
  if (!parsed?.success || !ROLE_STATUSES.includes(row.status)) {
    logFormCode('volunteer_role_invalid')
    return null
  }
  return {
    id: row.id,
    slug: row.slug,
    status: row.status,
    position: row.position,
    revision: row.revision,
    content: parsed.data,
  }
}

const valid = (role: VolunteerRole | null): role is VolunteerRole => role !== null

/** An audit entry about one role, written only if `proof` (SQL with its bindings) finds a row. */
function audit(
  db: D1Database,
  action: string,
  roleId: string,
  actor: string,
  now: number,
  proof: { sql: string; bind: unknown[] },
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
       SELECT ?, ?, ?, ?, 'volunteer_roles', ?, ? WHERE EXISTS (${proof.sql})`,
    )
    .bind(crypto.randomUUID(), now, actor, action, roleId, auditLogDeleteAfter(now), ...proof.bind)
}

/** Every role, in the order the site lists them, for the admin. */
export async function listRoles(db: D1Database): Promise<VolunteerRole[]> {
  const { results } = await db
    .prepare(`SELECT ${COLUMNS} FROM volunteer_roles ${ORDER}`)
    .all<RoleRow>()
  return results.map(toRole).filter(valid)
}

export async function findRole(db: D1Database, id: string): Promise<VolunteerRole | null> {
  const row = await db
    .prepare(`SELECT ${COLUMNS} FROM volunteer_roles WHERE id = ?`)
    .bind(id)
    .first<RoleRow>()
  return row ? toRole(row) : null
}

export async function findRoleBySlug(db: D1Database, slug: string): Promise<VolunteerRole | null> {
  const row = await db
    .prepare(`SELECT ${COLUMNS} FROM volunteer_roles WHERE slug = ?`)
    .bind(slug)
    .first<RoleRow>()
  return row ? toRole(row) : null
}

/** The listed and open roles, as cards, in order. Drafts never leave the admin. */
export async function publicRoles(db: D1Database, locale?: string): Promise<ListedRole[]> {
  const { results } = await db
    .prepare(`SELECT ${COLUMNS} FROM volunteer_roles WHERE status IN ('listed', 'open') ${ORDER}`)
    .all<RoleRow>()
  return results
    .map(toRole)
    .filter(valid)
    .map((role) => listedRoleOf(role, locale))
}

/** An open role with its page, or null for a draft, listed or unknown one. */
export async function openRole(
  db: D1Database,
  slug: string,
  locale?: string,
): Promise<OpenRole | null> {
  const role = await findRoleBySlug(db, slug)
  if (role?.status !== 'open') return null
  const form = await applicationForm(db, role.slug)
  return { ...openRoleOf(role, locale), purpose: form?.purpose ?? null }
}

/**
 * Whether a change to this role shows on the public site: anything done to a listed or open role,
 * or moving a role out of draft. Those need `volunteer_roles.publish`, with a fresh passkey, as
 * publishing a form does; changes to a draft need only `volunteer_roles.edit`.
 */
export function changesLiveSite(role: Pick<VolunteerRole, 'status'>, to?: RoleStatus): boolean {
  return role.status !== 'draft' || (to !== undefined && to !== 'draft')
}

/**
 * The role's application form, as far as opening the role needs to know: its state, whether a
 * version is published, and the P3 purpose that version collects for.
 */
export async function applicationForm(
  db: D1Database,
  slug: string,
): Promise<{
  id: string
  status: 'draft' | 'open' | 'closed'
  published: boolean
  purpose: string | null
} | null> {
  const row = await db
    .prepare(
      `SELECT f.id, f.status, f.live_version,
         (SELECT json_extract(v.settings, '$.purpose') FROM forms_versions v
          WHERE v.form_id = f.id AND v.number = f.live_version) AS purpose
       FROM forms_forms f WHERE f.slug = ?`,
    )
    .bind(slug)
    .first<{
      id: string
      status: 'draft' | 'open' | 'closed'
      live_version: number | null
      purpose: string | null
    }>()
  return row
    ? {
        id: row.id,
        status: row.status,
        published: row.live_version !== null,
        purpose: row.purpose,
      }
    : null
}

/** Whether a P3 purpose is one for applications, which a role's form must collect for. */
export function isApplicationPurpose(purpose: string | null | undefined): boolean {
  return (
    typeof purpose === 'string' &&
    Object.hasOwn(purposes, purpose) &&
    purposes[purpose as PurposeId].kind === 'application'
  )
}

export type CreateRoleResult =
  | { ok: true; id: string }
  | { ok: false; error: 'slug_invalid' | 'slug_taken' | 'checks_failed'; problems?: RoleProblem[] }

/**
 * A new draft role with a title and nothing else, listed last. Its slug is fixed from now on,
 * because its application form and its address take it. A slug a form already has is refused,
 * so a role never takes over a form someone else built; the role's form is made afterwards.
 */
export async function createRole(
  db: D1Database,
  input: { slug: unknown; title: unknown },
  actor: string,
  now = nowSeconds(),
): Promise<CreateRoleResult> {
  if (
    typeof input.slug !== 'string' ||
    !ROLE_SLUG_PATTERN.test(input.slug) ||
    RESERVED_SLUGS.includes(input.slug)
  )
    return { ok: false, error: 'slug_invalid' }
  const title = roleTextSchema.shape.title.safeParse(input.title)
  if (!title.success)
    return {
      ok: false,
      error: 'checks_failed',
      problems: [{ locale: ROLE_SOURCE_LOCALE, where: 'title', code: 'required' }],
    }
  const content = { [ROLE_SOURCE_LOCALE]: blankRoleText(title.data) }
  const problems = roleProblems(content, 'draft')
  if (problems.length > 0) return { ok: false, error: 'checks_failed', problems }
  if (await applicationForm(db, input.slug)) return { ok: false, error: 'slug_taken' }

  const id = crypto.randomUUID()
  const [inserted] = await db.batch([
    db
      .prepare(
        `INSERT INTO volunteer_roles (id, slug, status, position, revision, content, created_at, updated_at)
         SELECT ?, ?, 'draft', COALESCE(MAX(position), 0) + 1, 1, ?, ?, ? FROM volunteer_roles
         WHERE NOT EXISTS (SELECT 1 FROM forms_forms WHERE slug = ?)
         ON CONFLICT (slug) DO NOTHING`,
      )
      .bind(id, input.slug, JSON.stringify(content), now, now, input.slug),
    audit(db, 'create_volunteer_role', id, actor, now, {
      sql: `SELECT 1 FROM volunteer_roles WHERE id = ? AND created_at = ?`,
      bind: [id, now],
    }),
  ])
  if ((inserted?.meta.changes ?? 0) !== 1) return { ok: false, error: 'slug_taken' }
  return { ok: true, id }
}

export type ChangeResult =
  | { ok: true; revision: number }
  | {
      ok: false
      error:
        | 'not_found'
        | 'invalid'
        | 'changed'
        | 'checks_failed'
        | 'form_not_ready'
        | 'form_not_application'
      problems?: RoleProblem[]
    }

/**
 * Saves a role's words, if nobody has saved it since `revision`. The words must pass the copy
 * checks, and still be enough for the role's status, so an open role never loses its page.
 *
 * `role` is the row the route read to decide who may make this change. The write binds that
 * row's revision and status, never a later read, so a role that went live after the route's check
 * comes back as changed rather than being written without the publishing permission.
 */
export async function saveRole(
  db: D1Database,
  role: VolunteerRole,
  input: { revision: unknown; content: unknown },
  actor: string,
  now = nowSeconds(),
): Promise<ChangeResult> {
  const { id } = role
  if (role.revision !== input.revision) return { ok: false, error: 'changed' }
  const content = roleContentSchema.safeParse(input.content)
  if (!content.success) return { ok: false, error: 'invalid' }
  const problems = roleProblems(content.data, role.status)
  if (problems.length > 0) return { ok: false, error: 'checks_failed', problems }

  const next = role.revision + 1
  const [updated] = await db.batch([
    db
      .prepare(
        `UPDATE volunteer_roles SET content = ?, revision = ?, updated_at = ?
         WHERE id = ? AND revision = ? AND status = ?`,
      )
      .bind(JSON.stringify(content.data), next, now, id, role.revision, role.status),
    // Only if the update just before it wrote the row: another write that reached the same
    // revision in the same second must not be recorded as this one.
    audit(db, 'edit_volunteer_role', id, actor, now, {
      sql: `SELECT 1 WHERE changes() = 1`,
      bind: [],
    }),
  ])
  if ((updated?.meta.changes ?? 0) !== 1) return { ok: false, error: 'changed' }
  return { ok: true, revision: next }
}

const STATUS_AUDIT: Record<RoleStatus, string> = {
  draft: 'unlist_volunteer_role',
  listed: 'list_volunteer_role',
  open: 'open_volunteer_role',
}

/**
 * Moves a role to draft, listed or open. Its saved words must be enough for the new status, and
 * opening needs its application form: a stored form with the role's slug and a published version.
 * The form may be closed; its page then says so. As with `saveRole`, `role` is the row the route
 * checked, and the write is bound to its revision and status.
 */
export async function setRoleStatus(
  db: D1Database,
  role: VolunteerRole,
  input: { revision: unknown; status: unknown },
  actor: string,
  now = nowSeconds(),
): Promise<ChangeResult> {
  const { id } = role
  if (!ROLE_STATUSES.includes(input.status as RoleStatus)) return { ok: false, error: 'invalid' }
  const status = input.status as RoleStatus
  if (role.revision !== input.revision) return { ok: false, error: 'changed' }
  if (status === role.status) {
    // Nothing to write, but only if the role is still as the route saw it.
    const current = await findRole(db, id)
    return current?.revision === role.revision
      ? { ok: true, revision: role.revision }
      : { ok: false, error: 'changed' }
  }
  const problems = roleProblems(role.content, status)
  if (problems.length > 0) return { ok: false, error: 'checks_failed', problems }
  if (status === 'open') {
    const form = await applicationForm(db, role.slug)
    if (!form?.published) return { ok: false, error: 'form_not_ready' }
    // Its answers are kept, read and deleted under an application purpose from P3 (P3, P4).
    if (!isApplicationPurpose(form.purpose)) return { ok: false, error: 'form_not_application' }
  }

  const next = role.revision + 1
  const [updated] = await db.batch([
    db
      .prepare(
        `UPDATE volunteer_roles SET status = ?, revision = ?, updated_at = ?
         WHERE id = ? AND revision = ? AND status = ?`,
      )
      .bind(status, next, now, id, role.revision, role.status),
    // Only if the update just before it wrote the row: another write that reached the same
    // revision in the same second must not be recorded as this one.
    audit(db, STATUS_AUDIT[status], id, actor, now, {
      sql: `SELECT 1 WHERE changes() = 1`,
      bind: [],
    }),
  ])
  if ((updated?.meta.changes ?? 0) !== 1) return { ok: false, error: 'changed' }
  return { ok: true, revision: next }
}

/** The role next to this one in the list, up or down, or null at the end. */
export async function neighbour(
  db: D1Database,
  id: string,
  direction: 'up' | 'down',
): Promise<{ role: VolunteerRole; other: VolunteerRole } | null> {
  const roles = await listRoles(db)
  const index = roles.findIndex((role) => role.id === id)
  const role = roles[index]
  const other = roles[direction === 'up' ? index - 1 : index + 1]
  return role && other ? { role, other } : null
}

export type MoveResult = { ok: true } | { ok: false; error: 'not_found' | 'invalid' | 'changed' }

/**
 * Swaps a role with the one above or below it. The two rows are given each other's places in one
 * batch, and only if neither has moved since they were read. Every role is created in a place of
 * its own, so two sharing one only happens through an edit outside the app, and is refused.
 */
export async function moveRole(
  db: D1Database,
  pair: { role: VolunteerRole; other: VolunteerRole },
  actor: string,
  now = nowSeconds(),
): Promise<MoveResult> {
  const { role, other } = pair
  const [mine, theirs] = [other.position, role.position]
  if (mine === theirs) return { ok: false, error: 'invalid' }
  const [first, second] = await db.batch([
    // Only if neither has moved or changed status since the route checked who may move them.
    db
      .prepare(
        `UPDATE volunteer_roles SET position = ? WHERE id = ? AND position = ? AND status = ?
         AND EXISTS (SELECT 1 FROM volunteer_roles WHERE id = ? AND position = ? AND status = ?)`,
      )
      .bind(mine, role.id, role.position, role.status, other.id, other.position, other.status),
    db
      .prepare(
        `UPDATE volunteer_roles SET position = ? WHERE id = ? AND position = ?
         AND EXISTS (SELECT 1 FROM volunteer_roles WHERE id = ? AND position = ?)`,
      )
      .bind(theirs, other.id, other.position, role.id, mine),
    // One entry for each role, as both change place on the list.
    ...[role, other].map((moved) =>
      audit(db, 'move_volunteer_role', moved.id, actor, now, {
        sql: `SELECT 1 FROM volunteer_roles a, volunteer_roles b
              WHERE a.id = ? AND a.position = ? AND b.id = ? AND b.position = ?`,
        bind: [role.id, mine, other.id, theirs],
      }),
    ),
  ])
  if ((first?.meta.changes ?? 0) !== 1 || (second?.meta.changes ?? 0) !== 1) {
    // Put the first back if the second lost a race, so nothing is left half moved.
    if ((first?.meta.changes ?? 0) === 1)
      await db
        .prepare(`UPDATE volunteer_roles SET position = ? WHERE id = ? AND position = ?`)
        .bind(role.position, role.id, mine)
        .run()
    return { ok: false, error: 'changed' }
  }
  return { ok: true }
}

export type DeleteResult =
  { ok: true } | { ok: false; error: 'not_found' | 'not_draft' | 'form_exists' }

/**
 * Deletes a draft role. A listed or open role must go back to draft first, so nothing on the
 * public site disappears in one step. A role with an application form is refused too: while the
 * role exists it holds that form back, and deleting it would put the form on the public site at
 * `/f/<slug>` without the publishing permission. Forms have no delete, so such a role stays
 * as a draft, which keeps it and its form off the site.
 */
export async function deleteRole(
  db: D1Database,
  id: string,
  actor: string,
  now = nowSeconds(),
): Promise<DeleteResult> {
  const role = await findRole(db, id)
  if (!role) return { ok: false, error: 'not_found' }
  if (role.status !== 'draft') return { ok: false, error: 'not_draft' }
  if (await applicationForm(db, role.slug)) return { ok: false, error: 'form_exists' }
  // The audit entry first, while the row still exists to prove it; both commit or neither does.
  // Both repeat the checks above, so a form made in between still stops the delete.
  const stillDeletable = `id = ? AND status = 'draft'
    AND NOT EXISTS (SELECT 1 FROM forms_forms f WHERE f.slug = volunteer_roles.slug)`
  const [, removed] = await db.batch([
    audit(db, 'delete_volunteer_role', id, actor, now, {
      sql: `SELECT 1 FROM volunteer_roles WHERE ${stillDeletable}`,
      bind: [id],
    }),
    db.prepare(`DELETE FROM volunteer_roles WHERE ${stillDeletable}`).bind(id),
  ])
  if ((removed?.meta.changes ?? 0) !== 1)
    return (await applicationForm(db, role.slug))
      ? { ok: false, error: 'form_exists' }
      : { ok: false, error: 'not_found' }
  return { ok: true }
}

/**
 * Whether a form's slug belongs to a volunteer role that isn't open. That form is the role's
 * application, so it is answered only while the role is open, and never at `/f/<slug>` by another
 * way in.
 */
export async function heldBackByRole(db: D1Database, slug: string): Promise<boolean> {
  const row = await db
    .prepare(`SELECT status FROM volunteer_roles WHERE slug = ?`)
    .bind(slug)
    .first<{ status: string }>()
  return row !== null && row.status !== 'open'
}
