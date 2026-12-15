import { defineEventHandler, setResponseHeader } from 'h3'
import { people } from '../../../db/schema/identity'
import { requirePermission } from '../../../utils/auth/actor'
import { audit, listGroups, peopleContext, summarise } from '../../../utils/admin/people'

/**
 * Everyone with an account, by community name, with their status, kind,
 * roles and groups (#230). Never an own-email address. Opening the list is
 * audited before anything is read.
 */
export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const actor = requirePermission(event, 'people.read')
  const { store, db } = await peopleContext(event)
  await audit(db, actor, 'view_people', null)
  const rows = await store.db.select().from(people)
  const summaries = await summarise(store, rows)
  summaries.sort((a, b) => a.callName.localeCompare(b.callName, 'en-GB'))
  return { ok: true, people: summaries, groups: await listGroups(store) }
})
