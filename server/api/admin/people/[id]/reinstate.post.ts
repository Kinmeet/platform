import { defineEventHandler } from 'h3'
import { unsuspendPerson } from '../../../../identity/people'
import { requirePermission } from '../../../../utils/auth/actor'
import {
  auditEntry,
  idParam,
  identityCall,
  peopleContext,
  refuseSelf,
} from '../../../../utils/admin/people'

/** Lifts a suspension (#230). Needs `people.suspend` with a fresh passkey. Audited. */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'people.suspend')
  const id = idParam(event, 'id')
  const { store } = await peopleContext(event)
  await refuseSelf(store, actor, id)
  await identityCall(() =>
    unsuspendPerson(store, id, [auditEntry(store, actor, 'reinstate_person', id)]),
  )
  return { ok: true }
})
