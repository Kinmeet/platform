import { defineEventHandler, setResponseHeader, setResponseStatus } from 'h3'
import { getPerson } from '../../../../identity/people'
import { requirePermission } from '../../../../utils/auth/actor'
import {
  audit,
  hasPasskey,
  idParam,
  listGroups,
  peopleContext,
  summarise,
} from '../../../../utils/admin/people'

/** One person, as on the list, and whether they have a passkey yet (#230). Audited. */
export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const actor = requirePermission(event, 'people.read')
  const id = idParam(event, 'id')
  const { store, db } = await peopleContext(event)
  const row = await getPerson(store, id)
  if (!row) {
    setResponseStatus(event, 404)
    return { ok: false, error: 'not_found' }
  }
  await audit(db, actor, 'view_person', id)
  const [person] = await summarise(store, [row])
  return {
    ok: true,
    person,
    passkey: row.kind === 'managed' ? await hasPasskey(store, id) : false,
    groups: await listGroups(store),
  }
})
