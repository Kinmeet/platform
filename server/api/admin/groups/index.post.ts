import { defineEventHandler } from 'h3'
import { z } from 'zod'
import { groupKinds } from '../../../db/schema/identity'
import { createGroup } from '../../../identity/groups'
import { nowSeconds } from '../../../identity/store'
import { requirePermission } from '../../../utils/auth/actor'
import { auditEntry, checkedBody, identityCall, peopleContext } from '../../../utils/admin/people'

const body = z.object({
  kind: z.enum(groupKinds),
  slug: z.string().max(100),
  name: z.string().max(200),
})

/** Creates a local group or a team (#230, ADR-0016). Needs `groups.manage`. Audited. */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'groups.manage')
  const input = await checkedBody(event, body)
  const { store } = await peopleContext(event)
  const now = nowSeconds()
  const id = await identityCall(() =>
    createGroup(store, input, actor.id, now, (groupId) => [
      auditEntry(store, actor, 'create_group', groupId, now),
    ]),
  )
  return { ok: true, id }
})
