import { defineEventHandler } from 'h3'
import { freshWindowFor } from '../../../../../../../shared/auth/permissions'
import { getGroup, removeMember, rolesConferredBy } from '../../../../../../identity/groups'
import { nowSeconds } from '../../../../../../identity/store'
import { isFresh, requirePermission } from '../../../../../../utils/auth/actor'
import {
  auditEntry,
  idParam,
  identityCall,
  notFound,
  peopleContext,
  refuseSelf,
  requireHoldsRoles,
  stepUpRequired,
} from '../../../../../../utils/admin/people'

/**
 * Takes someone out of a group (#230). Needs `groups.manage`; leaving a team
 * that carries roles ends them, so that also needs `roles.grant` with a
 * fresh passkey, and nobody removes themselves from one.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'groups.manage')
  const id = idParam(event, 'id')
  const personId = idParam(event, 'pid')
  const { store } = await peopleContext(event)
  const now = nowSeconds()
  if (!(await getGroup(store, id))) notFound()
  const conferred = await rolesConferredBy(store, id, now)
  if (conferred.length > 0) {
    await refuseSelf(store, actor, personId)
    requireHoldsRoles(actor, conferred)
    if (
      actor.permissions.has('roles.grant') &&
      !isFresh(actor, undefined, freshWindowFor('roles.grant'))
    )
      stepUpRequired()
  }
  const removed = await identityCall(() =>
    removeMember(
      store,
      id,
      personId,
      actor.id,
      {
        roleGrant:
          actor.permissions.has('roles.grant') &&
          isFresh(actor, undefined, freshWindowFor('roles.grant')),
      },
      now,
      [auditEntry(store, actor, 'remove_group_member', `${id}/${personId}`, now)],
    ),
  )
  if (!removed) notFound()
  return { ok: true }
})
