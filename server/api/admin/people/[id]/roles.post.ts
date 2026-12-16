import { defineEventHandler, setResponseStatus } from 'h3'
import { z } from 'zod'
import { boardApprovedRoles, cleanApprovalRef } from '../../../../../shared/auth/board-approval'
import { grantRoleToPerson, isP4Role } from '../../../../identity/roles'
import { nowSeconds } from '../../../../identity/store'
import { requirePermission } from '../../../../utils/auth/actor'
import {
  auditEntry,
  checkedBody,
  idParam,
  identityCall,
  peopleContext,
  refuseSelf,
  refuseTwoPersonSubject,
  requireHoldsRoles,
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
 * themselves a role, or a network-wide role with permissions they don't
 * hold themselves.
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
  const { store } = await peopleContext(event)
  await refuseSelf(store, actor, id)
  const now = nowSeconds()
  // Changing the roles of the safeguarding lead or deputy needs two people (Nadia, #356).
  await refuseTwoPersonSubject(store, actor, id, now)
  if (isP4Role(input.role)) requireHoldsRoles(actor, [input.role])
  // The assignment, its approval reference and the audit entry commit together.
  const assignment = await identityCall(() =>
    grantRoleToPerson(
      store,
      id,
      { role: input.role, scopeGroupId: input.scopeGroupId ?? null, approvalRef },
      actor.id,
      now,
      (assignmentId) => [auditEntry(store, actor, 'grant_role', assignmentId, now)],
    ),
  )
  return { ok: true, id: assignment }
})
