import { defineEventHandler } from 'h3'
import { nestingOf, unnestGroup } from '../../../../../../identity/groups'
import { nowSeconds } from '../../../../../../identity/store'
import { requirePermission } from '../../../../../../utils/auth/actor'
import { nestingAuthority } from '../../../../../../utils/admin/nesting'
import {
  auditEntry,
  idParam,
  identityCall,
  notFound,
  peopleContext,
} from '../../../../../../utils/admin/people'

/**
 * Takes a group out of a team (#395). Everyone in it stops counting as being
 * in the team and loses its roles, so it needs the same checks as removing
 * people from that team. Audited.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'groups.manage')
  const id = idParam(event, 'id')
  const parentId = idParam(event, 'pid')
  const { store } = await peopleContext(event)
  const now = nowSeconds()
  // Not inside that team (or either is unknown): 404 before any passkey or role check.
  if (!(await nestingOf(store, id)).parentIds.includes(parentId)) notFound()
  const authority = await nestingAuthority(event, store, actor, parentId, id, now, false)
  // Taking a group out never needs the board, so this only narrows the type.
  if (!authority) return { ok: false, error: 'approval_required' }
  await identityCall(() =>
    unnestGroup(store, parentId, id, actor.id, authority, now, [
      auditEntry(store, actor, 'unnest_group', `${parentId}/${id}`, now),
    ]),
  )
  return { ok: true }
})
