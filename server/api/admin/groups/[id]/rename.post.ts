import { defineEventHandler } from 'h3'
import { z } from 'zod'
import { getGroup, renameGroup } from '../../../../identity/groups'
import { nowSeconds } from '../../../../identity/store'
import { requirePermission } from '../../../../utils/auth/actor'
import {
  auditEntry,
  checkedBody,
  idParam,
  identityCall,
  notFound,
  peopleContext,
} from '../../../../utils/admin/people'

const body = z.object({ name: z.string().max(200) })

/**
 * Renames a local group or team (#395). Needs `groups.manage`. The short name
 * stays the same, because links and addresses use it. Audited.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'groups.manage')
  const id = idParam(event, 'id')
  const input = await checkedBody(event, body)
  const { store } = await peopleContext(event)
  if (!(await getGroup(store, id))) notFound()
  const now = nowSeconds()
  await identityCall(() =>
    renameGroup(store, id, input.name, [auditEntry(store, actor, 'rename_group', id, now)]),
  )
  return { ok: true }
})
