import { and, eq } from 'drizzle-orm'
import { defineEventHandler, setResponseStatus } from 'h3'
import { roleAssignments } from '../../../../../../db/schema/identity'
import { endRole, isP4Role } from '../../../../../../identity/roles'
import { nowSeconds } from '../../../../../../identity/store'
import { requirePermission } from '../../../../../../utils/auth/actor'
import {
  auditEntry,
  idParam,
  identityCall,
  peopleContext,
  refuseSelf,
  refuseTwoPersonSubject,
  requireHoldsRoles,
} from '../../../../../../utils/admin/people'

/**
 * Ends one of a person's roles now (#230). Needs `roles.grant` with a fresh
 * passkey; ending the safeguarding lead's role needs two people, so it is
 * refused here, as is any change to the roles of someone who holds it, directly
 * or through a team. Nobody ends their own role this way, or a role whose
 * permissions they don't hold themselves, as with granting.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'roles.grant')
  const id = idParam(event, 'id')
  const assignmentId = idParam(event, 'aid')
  const { store } = await peopleContext(event)
  await refuseSelf(store, actor, id)
  const held = await store.db
    .select({ role: roleAssignments.role })
    .from(roleAssignments)
    .where(and(eq(roleAssignments.id, assignmentId), eq(roleAssignments.personId, id)))
  if (held.length === 0) {
    setResponseStatus(event, 404)
    return { ok: false, error: 'not_found' }
  }
  const now = nowSeconds()
  await refuseTwoPersonSubject(store, actor, id, now)
  const role = held[0]!.role
  if (isP4Role(role)) requireHoldsRoles(actor, [role])
  await identityCall(() =>
    endRole(store, assignmentId, actor.id, now, {}, [
      auditEntry(store, actor, 'end_role', assignmentId, now),
    ]),
  )
  return { ok: true }
})
