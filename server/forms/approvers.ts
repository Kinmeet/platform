/**
 * Whether anyone besides the acting person can give a form's second approval (the founder,
 * 16 December 2026). While nobody else holds `forms.approve_second`, the only admin may approve
 * a version they asked for or changed, on a screen that lists why it needed a second person, and
 * the audit log records it as `approve_form_version_alone`. As soon as a second person holds the
 * permission, the usual rule returns by itself: someone else must approve.
 *
 * Counts people on the platform (`people` and `role_assignments`), through `activeGrants`, so
 * roles held through a team count too. Someone signed in only through Kinmeet mail, with roles
 * granted there and no matching person, can't be seen here; mail sign-in for name@ accounts ends
 * with chunk 2 of ADR-0016. Reads ids and roles only, never a sealed column, so it needs no keys.
 * It walks every person who can sign in, which is fine while there are a handful.
 */
import type { D1Database } from '@cloudflare/workers-types'
import { inArray } from 'drizzle-orm'
import { accessFor } from '../../shared/auth/permissions'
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
  return false
}
