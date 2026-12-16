import { defineEventHandler, getRouterParam, readBody, setResponseStatus } from 'h3'
import { setWindow } from '../../../../forms/store'
import { requirePermission } from '../../../../utils/auth/actor'
import { useDb } from '../../../../utils/db/env'

/**
 * Sets when a form opens and closes and how many responses it takes:
 * `{ opensAt, closesAt, responseCap }`, each a number or `null` (SRV-06, #225). Audited.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'forms.publish')
  const body = await readBody(event)
  const input =
    body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {}
  const result = await setWindow(useDb(event), getRouterParam(event, 'id') ?? '', input, actor.id)
  if (!result.ok)
    setResponseStatus(
      event,
      result.error === 'not_found' ? 404 : result.error === 'changed' ? 409 : 422,
    )
  return result
})
