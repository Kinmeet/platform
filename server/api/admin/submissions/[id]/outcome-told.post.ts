import { defineEventHandler, getRouterParam, setResponseStatus } from 'h3'
import { requirePermission } from '../../../../utils/auth/actor'
import { markOutcomeTold } from '../../../../utils/db/admin'
import { useDb } from '../../../../utils/db/env'

/**
 * "Mark outcome told" on any submission whose version allows it (#160).
 * Behind the admin sign-in (#174). Only the first time counts.
 */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  const done = await markOutcomeTold(
    useDb(event),
    id,
    requirePermission(event, 'submissions.decide').id,
    undefined,
    'any',
  )
  if (!done) {
    setResponseStatus(event, 404)
    return { ok: false, error: 'not_found' }
  }
  return { ok: true }
})
