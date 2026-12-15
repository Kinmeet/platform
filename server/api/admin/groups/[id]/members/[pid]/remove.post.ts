import { defineEventHandler } from 'h3'
import { getGroup, removeMember, rolesConferredBy } from '../../../../../../identity/groups'
import { nowSeconds } from '../../../../../../identity/store'
import { isFresh, requirePermission } from '../../../../../../utils/auth/actor'
import {
  audit,
  idParam,
  identityCall,
  notFound,
  peopleContext,
  refuseSelf,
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
  const { store, db } = await peopleContext(event)
  const now = nowSeconds()
  if (!(await getGroup(store, id))) notFound()
  if ((await rolesConferredBy(store, id, now)).length > 0) {
    await refuseSelf(store, actor, personId)
    if (actor.permissions.has('roles.grant') && !isFresh(actor)) stepUpRequired()
  }
  const removed = await identityCall(() =>
    removeMember(
      store,
      id,
      personId,
      actor.id,
      {
        roleGrant: actor.permissions.has('roles.grant') && isFresh(actor),
      },
      now,
    ),
  )
  if (!removed) notFound()
  await audit(db, actor, 'remove_group_member', `${id}/${personId}`, now)
  return { ok: true }
})
