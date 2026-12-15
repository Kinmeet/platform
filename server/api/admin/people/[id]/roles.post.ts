import { eq } from 'drizzle-orm'
import { defineEventHandler, setResponseStatus } from 'h3'
import { z } from 'zod'
import { boardApprovedRoles, cleanApprovalRef } from '../../../../../shared/auth/board-approval'
import { roleAssignments } from '../../../../db/schema/identity'
import { grantRoleToPerson } from '../../../../identity/roles'
import { nowSeconds } from '../../../../identity/store'
import { requirePermission } from '../../../../utils/auth/actor'
import {
  audit,
  checkedBody,
  idParam,
  identityCall,
  peopleContext,
  refuseSelf,
} from '../../../../utils/admin/people'

const body = z.object({
  role: z.string().min(1).max(64),
  scopeGroupId: z.string().uuid().nullable().optional(),
  approvalRef: z.string().max(200).nullable().optional(),
})

/**
 * Gives a person a role, for the whole network or for one local group
 * (#230, ADR-0016). Needs `roles.grant` with a fresh passkey. The identity
 * module enforces which roles need a group, which an own-email account may
 * hold, and two people for the safeguarding lead's role. Nobody grants
 * themselves a role.
 *
 * An organiser or group safeguarding contact role is a reserved matter for
 * the board (F4): its grant needs a reference to the approval, stored with
 * the assignment (`shared/auth/board-approval.ts`).
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'roles.grant')
  const id = idParam(event, 'id')
  const input = await checkedBody(event, body)
  const approvalRef = boardApprovedRoles.has(input.role)
    ? cleanApprovalRef(input.approvalRef)
    : null
  if (boardApprovedRoles.has(input.role) && !approvalRef) {
    setResponseStatus(event, 400)
    return { ok: false, error: 'approval_required' }
  }
  const { store, db } = await peopleContext(event)
  await refuseSelf(store, actor, id)
  const now = nowSeconds()
  const assignment = await identityCall(() =>
    grantRoleToPerson(
      store,
      id,
      { role: input.role, scopeGroupId: input.scopeGroupId ?? null },
      actor.id,
      now,
    ),
  )
  if (approvalRef) {
    await store.db
      .update(roleAssignments)
      .set({ approvalRef })
      .where(eq(roleAssignments.id, assignment))
  }
  await audit(db, actor, 'grant_role', assignment, now)
  return { ok: true, id: assignment }
})
