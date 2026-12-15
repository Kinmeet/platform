import { defineEventHandler, getRouterParam, setResponseStatus } from 'h3'
import { requirePermission } from '../../../../utils/auth/actor'
import { markReplied } from '../../../../utils/db/admin'
import { useDb } from '../../../../utils/db/env'

/** "Mark replied" on a say hello message (#32). Behind the admin sign-in (#174). */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  const done = await markReplied(useDb(event), id, requirePermission(event, 'submissions.move').id)
  if (!done) {
    setResponseStatus(event, 404)
    return { ok: false, error: 'not_found' }
  }
  return { ok: true }
})
