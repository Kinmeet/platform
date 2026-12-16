import { and, eq } from 'drizzle-orm'
import { defineEventHandler, setResponseStatus } from 'h3'
import { roleAssignments } from '../../../../../../db/schema/identity'
import { endRole } from '../../../../../../identity/roles'
import { nowSeconds } from '../../../../../../identity/store'
import { requirePermission } from '../../../../../../utils/auth/actor'
import {
  auditEntry,
  idParam,
  identityCall,
  peopleContext,
  refuseSelf,
} from '../../../../../../utils/admin/people'

/**
 * Ends one of a person's roles now (#230). Needs `roles.grant` with a fresh
 * passkey; ending the safeguarding lead's role needs two people, so it is
 * refused here. Nobody ends their own role this way.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'roles.grant')
  const id = idParam(event, 'id')
  const assignmentId = idParam(event, 'aid')
  const { store } = await peopleContext(event)
  await refuseSelf(store, actor, id)
  const held = await store.db
    .select({ id: roleAssignments.id })
    .from(roleAssignments)
    .where(and(eq(roleAssignments.id, assignmentId), eq(roleAssignments.personId, id)))
  if (held.length === 0) {
    setResponseStatus(event, 404)
    return { ok: false, error: 'not_found' }
  }
  const now = nowSeconds()
  await identityCall(() =>
    endRole(store, assignmentId, actor.id, now, {}, [
      auditEntry(store, actor, 'end_role', assignmentId, now),
    ]),
  )
  return { ok: true }
})
