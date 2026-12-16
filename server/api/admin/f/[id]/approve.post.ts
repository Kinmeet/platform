import { defineEventHandler, getRouterParam, readBody, setResponseStatus } from 'h3'
import { approve } from '../../../../forms/store'
import { requirePermission } from '../../../../utils/auth/actor'
import { useDb } from '../../../../utils/db/env'

/**
 * The second approval of a pending version (`{ revision }`), by someone other than whoever asked
 * to publish it or last edited it (#173). Needs a fresh passkey check. While nobody else can
 * approve, the person who asked may approve alone with `{ revision, confirmedAlone: true }`
 * (`approve` in server/forms/store.ts).
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'forms.approve_second', { fresh: true })
  const body = ((await readBody(event)) ?? {}) as Record<string, unknown>
  const result = await approve(
    useDb(event),
    getRouterParam(event, 'id') ?? '',
    body.revision,
    actor.id,
    { confirmedAlone: body.confirmedAlone === true },
  )
  if (!result.ok)
    setResponseStatus(
      event,
      {
        checks_failed: 422,
        not_found: 404,
        same_person: 403,
        changed: 409,
        not_pending: 409,
        confirm_required: 428,
      }[result.error],
    )
  return result
})
