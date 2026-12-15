import { defineEventHandler, getRouterParam, readBody, setResponseStatus } from 'h3'
import { setStatus } from '../../../../forms/store'
import { requirePermission } from '../../../../utils/auth/actor'
import { useDb } from '../../../../utils/db/env'

/** Opens or closes a published form: `{ status: 'open' | 'closed' }` (#173). */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'forms.publish')
  const body = ((await readBody(event)) ?? {}) as Record<string, unknown>
  const result = await setStatus(
    useDb(event),
    getRouterParam(event, 'id') ?? '',
    body.status,
    actor.id,
  )
  if (result !== 'ok') setResponseStatus(event, result === 'invalid' ? 422 : 404)
  return result === 'ok' ? { ok: true } : { ok: false, error: result }
})
