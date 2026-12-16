import { defineEventHandler } from 'h3'
import { suspendPerson } from '../../../../identity/people'
import { activeGrants } from '../../../../identity/roles'
import { requireTwoPeople } from '../../../../identity/rules'
import { nowSeconds } from '../../../../identity/store'
import { requirePermission } from '../../../../utils/auth/actor'
import {
  auditEntry,
  idParam,
  identityCall,
  peopleContext,
  refuseSelf,
} from '../../../../utils/admin/people'

/**
 * Suspends someone at once and ends their sessions (#230, plan 5.5). Needs
 * `people.suspend` with a fresh passkey. Suspending the safeguarding lead or
 * deputy needs two people, which this screen does not offer yet, so it is
 * refused. Nobody suspends themselves.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'people.suspend')
  const id = idParam(event, 'id')
  const { store } = await peopleContext(event)
  await refuseSelf(store, actor, id)
  const now = nowSeconds()
  const roles = (await activeGrants(store, id, now)).map((grant) => grant.role)
  await identityCall(async () => {
    requireTwoPeople(roles, actor.id, { confirmedBy: null })
    await suspendPerson(store, id, now, [auditEntry(store, actor, 'suspend_person', id, now)])
  })
  return { ok: true }
})
