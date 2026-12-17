import { defineEventHandler, setResponseHeader } from 'h3'
import { requirePermission } from '../../../utils/auth/actor'
import { listGroupOverview, peopleContext } from '../../../utils/admin/people'

/**
 * Every local group and team, by name (#230), with where it sits and how many
 * people and managers it has (#395). Counts, not people, so not audited.
 */
export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  requirePermission(event, 'people.read')
  const { store } = await peopleContext(event)
  return { ok: true, groups: await listGroupOverview(store) }
})
