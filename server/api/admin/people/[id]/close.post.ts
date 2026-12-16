import { defineEventHandler } from 'h3'
import { closePerson } from '../../../../identity/people'
import { endAllRolesStatement } from '../../../../identity/roles'
import { nowSeconds } from '../../../../identity/store'
import { requirePermission } from '../../../../utils/auth/actor'
import {
  auditEntry,
  idParam,
  identityCall,
  peopleContext,
  refuseSelf,
  refuseTwoPersonSubject,
} from '../../../../utils/admin/people'

/**
 * Closes an account when someone leaves (#230, plan 5.5): their roles end
 * first, then the account closes and their sessions end. The record is
 * deleted 30 days later. Needs `people.close` with a fresh passkey. Closing
 * the safeguarding lead or deputy needs two people, so it is refused here,
 * whether they hold the role directly or through a team.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'people.close')
  const id = idParam(event, 'id')
  const { store } = await peopleContext(event)
  await refuseSelf(store, actor, id)
  const now = nowSeconds()
  await refuseTwoPersonSubject(store, actor, id, now)
  // Ending the roles, closing and the audit entry commit together, or not at all.
  await identityCall(async () => {
    const roles = await endAllRolesStatement(store, id, actor.id, now)
    await closePerson(store, id, now, [
      roles.statement,
      auditEntry(store, actor, 'close_person', id, now),
    ])
  })
  return { ok: true }
})
