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
  const authority = await nestingAuthority(event, store, actor, parentId, id, now, false)
  if (!authority) return { ok: false, error: 'approval_required' }
  if (!(await nestingOf(store, id)).parentIds.includes(parentId)) notFound()
  await identityCall(() =>
    unnestGroup(store, parentId, id, actor.id, authority, now, [
      auditEntry(store, actor, 'unnest_group', `${parentId}/${id}`, now),
    ]),
  )
  return { ok: true }
})
