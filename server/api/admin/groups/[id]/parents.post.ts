import { defineEventHandler } from 'h3'
import { z } from 'zod'
import { nestGroup } from '../../../../identity/groups'
import { nowSeconds } from '../../../../identity/store'
import { requirePermission } from '../../../../utils/auth/actor'
import { nestingAuthority } from '../../../../utils/admin/nesting'
import {
  auditEntry,
  checkedBody,
  idParam,
  identityCall,
  peopleContext,
} from '../../../../utils/admin/people'

const body = z.object({ parentId: z.string().uuid() })

/**
 * Puts a group inside a team, so everyone in it also counts as being in the
 * team and holds its roles (#395, ADR-0016). Needs `groups.manage`, and the
 * same checks as adding people when the team gives roles. Audited.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'groups.manage')
  const id = idParam(event, 'id')
  const input = await checkedBody(event, body)
  const { store } = await peopleContext(event)
  const now = nowSeconds()
  const authority = await nestingAuthority(event, store, actor, input.parentId, id, now, true)
  if (!authority) return { ok: false, error: 'approval_required' }
  await identityCall(() =>
    nestGroup(store, input.parentId, id, actor.id, authority, now, [
      auditEntry(store, actor, 'nest_group', `${input.parentId}/${id}`, now),
    ]),
  )
  return { ok: true }
})
