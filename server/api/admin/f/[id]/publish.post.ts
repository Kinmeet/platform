import { defineEventHandler, getRouterParam, readBody, setResponseStatus } from 'h3'
import { requestPublish } from '../../../../forms/store'
import { requirePermission } from '../../../../utils/auth/actor'
import { useDb } from '../../../../utils/db/env'

/**
 * Publishes the draft the publisher looked at (`{ revision }`), or asks for a second approver
 * when the change needs one (#173). Needs a fresh passkey check.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'forms.publish', { fresh: true })
  const body = ((await readBody(event)) ?? {}) as Record<string, unknown>
  const result = await requestPublish(
    useDb(event),
    getRouterParam(event, 'id') ?? '',
    body.revision,
    actor.id,
  )
  if (!result.ok)
    setResponseStatus(
      event,
      result.error === 'checks_failed' ? 422 : result.error === 'not_found' ? 404 : 409,
    )
  return result
})
