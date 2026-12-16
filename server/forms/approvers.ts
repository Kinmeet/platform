/**
 * Whether anyone besides the acting person can give a form's second approval (the founder,
 * 16 December 2026). While nobody else holds `forms.approve_second`, the only admin may approve
 * a version they asked for or changed, on a screen that lists why it needed a second person, and
 * the audit log records it as `approve_form_version_alone`. As soon as a second person holds the
 * permission, the usual rule returns by itself: someone else must approve.
 *
 * Counts two kinds of approver, and errs towards "someone else exists":
 * - people on the platform (`people` and `role_assignments`), through `activeGrants`, so roles
 *   held through a team count too. An `invited` person counts before they enrol, so inviting a
 *   second approver ends approving alone at once.
 * - anyone with a live Kinmeet mail session whose roles (kept in clear on the session) give the
 *   permission. Roles are still granted in Kinmeet mail, so a trustee who signs in only that way
 *   has no person here. A mail approver with no live session can't be seen; mail sign-in for
 *   name@ accounts ends with chunk 2 of ADR-0016, after which every approver is a person.
 *
 * Reads ids and roles only, never a sealed column, so it needs no keys. It makes one
 * `activeGrants` call per person, which is fine while there are a handful; make it one query
 * before there are dozens. The check and the approval's batch are not one transaction, so a role
 * granted between them still lets one approval through alone. Only a `roles.grant` holder can
 * cause that, which today is the same person.
 */
import type { D1Database } from '@cloudflare/workers-types'
import { inArray } from 'drizzle-orm'
import { accessFor, knownRoles } from '../../shared/auth/permissions'
import { people } from '../db/schema/identity'
import { activeGrants } from '../identity/roles'
import { identityDb, nowSeconds } from '../identity/store'

/**
 * True when a person other than the actor (under any id they sign in as, `actorIds`) holds
 * `forms.approve_second` across the whole network.
 */
export async function anotherApproverExists(
  d1: D1Database,
  actorIds: readonly string[],
  now: number = nowSeconds(),
): Promise<boolean> {
  const store = { db: identityDb(d1) }
  const own = new Set(
    actorIds.filter((id) => id.startsWith('person:')).map((id) => id.slice('person:'.length)),
  )
  const rows = await store.db
    .select({ id: people.id })
    .from(people)
    .where(inArray(people.status, ['active', 'invited']))
  for (const { id } of rows) {
    if (own.has(id)) continue
    const grants = await activeGrants(store, id, now)
    if (accessFor(grants).permissions.has('forms.approve_second')) return true
  }
  const mail = await d1
    .prepare(
      `SELECT DISTINCT subject, roles FROM sessions
       WHERE subject GLOB 'mail:*' AND roles IS NOT NULL AND expires_at > ?`,
    )
    .bind(now)
    .all<{ subject: string; roles: string }>()
  const mine = new Set(actorIds)
  for (const { subject, roles } of mail.results) {
    if (mine.has(subject)) continue
    const grants = knownRoles(parseJson(roles)).map((role) => ({ role, groupId: null }))
    if (accessFor(grants).permissions.has('forms.approve_second')) return true
  }
  return false
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    return []
  }
}
