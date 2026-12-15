import { defineEventHandler, getRouterParam, setResponseStatus } from 'h3'
import { requirePermission } from '../../../../utils/auth/actor'
import { markOutcomeTold } from '../../../../utils/db/admin'
import { useDb } from '../../../../utils/db/env'

/** "Mark outcome told" on an application (#32). Behind the admin sign-in (#174). */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  const done = await markOutcomeTold(
    useDb(event),
    id,
    requirePermission(event, 'submissions.decide').id,
  )
  if (!done) {
    // No such application, or the outcome was already recorded.
    setResponseStatus(event, 409)
    return { ok: false, error: 'not_changed' }
  }
  return { ok: true }
})
