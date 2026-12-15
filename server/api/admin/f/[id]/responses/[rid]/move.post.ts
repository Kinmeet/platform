import { defineEventHandler, readBody, setResponseStatus } from 'h3'
import { readableForm, responseOf } from '../../../../../../forms/access'
import { moveResponse } from '../../../../../../forms/responses'
import { useDb } from '../../../../../../utils/db/env'

/**
 * Moves a response on through its form's stages: `{ transition, reason? }` (#173). Somebody with a
 * conflict of interest on it may not.
 */
export default defineEventHandler(async (event) => {
  const { actor, form } = await readableForm(event, 'submissions.move')
  const { id, version } = await responseOf(event, form, actor)
  const body = ((await readBody(event)) ?? {}) as Record<string, unknown>
  const result = await moveResponse(
    useDb(event),
    version,
    id,
    { transition: body.transition, reason: body.reason },
    {
      id: actor.id,
      canDecide: actor.permissions.has('submissions.decide'),
    },
  )
  if (result !== 'moved')
    setResponseStatus(
      event,
      { not_found: 404, not_open: 409, changed: 409, reason_needed: 422, decide_needed: 403 }[
        result
      ],
    )
  return result === 'moved' ? { ok: true } : { ok: false, error: result }
})
