import { defineEventHandler } from 'h3'
import { closePerson } from '../../../../identity/people'
import { endAllRoles } from '../../../../identity/roles'
import { nowSeconds } from '../../../../identity/store'
import { requirePermission } from '../../../../utils/auth/actor'
import {
  audit,
  idParam,
  identityCall,
  peopleContext,
  refuseSelf,
} from '../../../../utils/admin/people'

/**
 * Closes an account when someone leaves (#230, plan 5.5): their roles end
 * first, then the account closes and their sessions end. The record is
 * deleted 30 days later. Needs `people.close` with a fresh passkey. Closing
 * the safeguarding lead or deputy needs two people, so it is refused here.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'people.close')
  const id = idParam(event, 'id')
  const { store, db } = await peopleContext(event)
  await refuseSelf(store, actor, id)
  const now = nowSeconds()
  await identityCall(async () => {
    await endAllRoles(store, id, actor.id, now)
    await closePerson(store, id, now)
  })
  await audit(db, actor, 'close_person', id, now)
  return { ok: true }
})
