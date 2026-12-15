import { defineEventHandler, getRouterParam, readBody, setResponseStatus } from 'h3'
import { approve } from '../../../../forms/store'
import { requirePermission } from '../../../../utils/auth/actor'
import { useDb } from '../../../../utils/db/env'

/**
 * The second approval of a pending version (`{ revision }`), by someone other than whoever asked
 * to publish it or last edited it (#173). Needs a fresh passkey check.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'forms.approve_second', { fresh: true })
  const body = ((await readBody(event)) ?? {}) as Record<string, unknown>
  const result = await approve(
    useDb(event),
    getRouterParam(event, 'id') ?? '',
    body.revision,
    actor.id,
  )
  if (!result.ok)
    setResponseStatus(
      event,
      { checks_failed: 422, not_found: 404, same_person: 403, changed: 409, not_pending: 409 }[
        result.error
      ],
    )
  return result
})
