import { defineEventHandler, setResponseHeader } from 'h3'
import { requirePermission } from '../../../utils/auth/actor'
import { listGroups, peopleContext } from '../../../utils/admin/people'

/** Every local group and team, by name (#230). No people, so not audited. */
export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  requirePermission(event, 'people.read')
  const { store } = await peopleContext(event)
  return { ok: true, groups: await listGroups(store) }
})
