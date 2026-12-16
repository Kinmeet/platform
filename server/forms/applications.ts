import type { D1Database } from '@cloudflare/workers-types'
import { areaOf } from '../../shared/forms/areas'
import { roleTextFor, type RoleStatus } from '../../shared/volunteer-roles'
import { nowSeconds } from '../utils/retention'
import { listRoles } from '../volunteer-roles/store'
import { listForms } from './store'

/** A volunteer role as the applications page names it: never its page or its words beyond the title. */
export interface ApplicationRole {
  id: string
  slug: string
  status: RoleStatus
  title: string
}

/** One application form, with the role that shares its address, when there is one. */
export interface ApplicationRow {
  form: {
    id: string
    slug: string
    status: 'draft' | 'open' | 'closed'
    liveVersion: number | null
    kept: number
    waiting: number
    /** When the newest kept application came in, in seconds, or `null` when none is kept. */
    newest: number | null
  }
  role: ApplicationRole | null
}

export interface ApplicationsOverview {
  /** Every application form: those with a role in the site's order of roles, then the rest by address. */
  rows: ApplicationRow[]
  /** Roles that have no application form yet, in the site's order. */
  rolesWithoutForm: ApplicationRole[]
}

/**
 * The applications page (#321, redesigned in the founder's option A): each application form named
 * by the volunteer role that shares its address (ADR-0020), with its counts, and the roles that
 * can't take applications yet because they have no form. Counts and dates only, never an answer,
 * so reading it is not audited, as the forms list isn't.
 */
export async function applicationsOverview(
  db: D1Database,
  now = nowSeconds(),
): Promise<ApplicationsOverview> {
  const [forms, roles, newest] = await Promise.all([
    listForms(db, { now }),
    listRoles(db),
    newestKept(db, now),
  ])
  const applications = forms.filter((form) => areaOf(form.purpose) === 'applications')
  const named = roles.map((role) => ({
    id: role.id,
    slug: role.slug,
    status: role.status,
    title: roleTextFor(role.content).title,
  }))
  const bySlug = new Map(named.map((role) => [role.slug, role]))
  const order = new Map(named.map((role, index) => [role.slug, index]))
  const rows = applications
    .map<ApplicationRow>((form) => ({
      form: {
        id: form.id,
        slug: form.slug,
        status: form.status,
        liveVersion: form.liveVersion,
        kept: form.kept,
        waiting: form.waiting,
        newest: newest.get(form.id) ?? null,
      },
      role: bySlug.get(form.slug) ?? null,
    }))
    .sort((a, b) => {
      const left = order.get(a.form.slug) ?? Number.MAX_SAFE_INTEGER
      const right = order.get(b.form.slug) ?? Number.MAX_SAFE_INTEGER
      return left - right || a.form.slug.localeCompare(b.form.slug)
    })
  const taken = new Set(forms.map((form) => form.slug))
  return { rows, rolesWithoutForm: named.filter((role) => !taken.has(role.slug)) }
}

/** When each form's newest kept response came in. */
async function newestKept(db: D1Database, now: number): Promise<Map<string, number>> {
  const { results } = await db
    .prepare(
      `SELECT form_id, MAX(received_at) AS newest FROM forms_responses
       WHERE delete_after > ? GROUP BY form_id`,
    )
    .bind(now)
    .all<{ form_id: string; newest: number }>()
  return new Map(results.map((row) => [row.form_id, row.newest]))
}
