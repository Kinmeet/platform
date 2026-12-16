import { defineEventHandler, readBody, setResponseStatus } from 'h3'
import { readableForm, responseOf } from '../../../../../../forms/access'
import { recordEvent } from '../../../../../../forms/responses'
import { useDb } from '../../../../../../utils/db/env'

/**
 * Records a reply sent or the outcome told, `{ event: 'replied' | 'outcome_told' }`, which
 * restarts the response's keeping time as its purpose counts it (#173). Somebody with a conflict
 * of interest on it may not (Nadia, #196).
 */
export default defineEventHandler(async (event) => {
  const { actor, form } = await readableForm(event, 'submissions.move')
  const { id, version } = await responseOf(event, form, actor)
  const body = ((await readBody(event)) ?? {}) as Record<string, unknown>
  const result = await recordEvent(useDb(event), version, id, body.event, actor.id)
  if (result !== 'recorded')
    setResponseStatus(
      event,
      { not_found: 404, not_counted: 422, not_decided: 409, already_told: 409 }[result],
    )
  return result === 'recorded' ? { ok: true } : { ok: false, error: result }
})
