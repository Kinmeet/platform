import { defineEventHandler, setResponseStatus } from 'h3'
import { z } from 'zod'
import { boardApprovedRoles } from '../../../../../shared/auth/board-approval'
import { freshWindowFor } from '../../../../../shared/auth/permissions'
import { memberRoles } from '../../../../db/schema/identity'
import { getGroup, rolesConferredBy, setMember } from '../../../../identity/groups'
import { getPerson } from '../../../../identity/people'
import { nowSeconds } from '../../../../identity/store'
import { isFresh, requirePermission } from '../../../../utils/auth/actor'
import {
  auditEntry,
  checkedBody,
  idParam,
  identityCall,
  identityRefusal,
  notFound,
  peopleContext,
  refuseSelf,
  requireHoldsRoles,
  stepUpRequired,
} from '../../../../utils/admin/people'

const body = z.object({
  personId: z.string().uuid(),
  role: z.enum(memberRoles),
})

/**
 * Adds someone to a group, or changes whether they manage it (#230,
 * ADR-0016). Needs `groups.manage`. Adding someone to a team that carries
 * roles is a role grant, so it also needs `roles.grant` with a fresh
 * passkey, and nobody adds themselves to one.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'groups.manage')
  const id = idParam(event, 'id')
  const input = await checkedBody(event, body)
  const { store } = await peopleContext(event)
  const now = nowSeconds()
  const person = await getPerson(store, input.personId)
  if (!person || !(await getGroup(store, id))) notFound()
  if (person.status === 'closed') identityRefusal('person_closed')
  const conferred = await rolesConferredBy(store, id, now)
  // A team carrying a board-approved role (F4) would grant it without a recorded approval.
  if (conferred.some((role) => boardApprovedRoles.has(role))) {
    setResponseStatus(event, 400)
    return { ok: false, error: 'approval_required' }
  }
  if (conferred.length > 0) {
    await refuseSelf(store, actor, input.personId)
    requireHoldsRoles(actor, conferred)
    if (
      actor.permissions.has('roles.grant') &&
      !isFresh(actor, undefined, freshWindowFor('roles.grant'))
    )
      stepUpRequired()
  }
  await identityCall(() =>
    setMember(
      store,
      id,
      input.personId,
      input.role,
      actor.id,
      {
        roleGrant:
          actor.permissions.has('roles.grant') &&
          isFresh(actor, undefined, freshWindowFor('roles.grant')),
      },
      now,
      [auditEntry(store, actor, 'set_group_member', `${id}/${input.personId}`, now)],
    ),
  )
  return { ok: true }
})
