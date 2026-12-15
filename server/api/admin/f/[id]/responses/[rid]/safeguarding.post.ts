import { defineEventHandler, getRouterParam, setResponseStatus } from 'h3'
import { readableForm, refuse, useSealedDb } from '../../../../../../forms/access'
import { canHandOver, handoverContent, readResponse } from '../../../../../../forms/responses'
import { versionById } from '../../../../../../forms/store'
import { handOverResponseFromEvent } from '../../../../../../safeguarding/handover'
import { requirePermission } from '../../../../../../utils/auth/actor'
import { useDb } from '../../../../../../utils/db/env'

/**
 * "Pass to safeguarding" (SG6): moves the response into the encrypted interim store and deletes
 * it here, with its answers and moves (#173). Any reader of a form with free text can.
 */
export default defineEventHandler(async (event) => {
  const { form } = await readableForm(event, 'submissions.read', { stillAllowed: true })
  const actor = requirePermission(event, 'safeguarding.hand_over')
  const db = useDb(event)
  const id = getRouterParam(event, 'rid') ?? ''
  const detail = await readResponse(await useSealedDb(event), form.id, id, actor.id)
  const version = detail ? await versionById(db, detail.versionId) : null
  if (!detail || !version) refuse(404, 'not_found')
  if (!canHandOver(version)) refuse(409, 'no_free_text')
  const result = await handOverResponseFromEvent(
    event,
    { id, content: handoverContent(form, version, detail), receivedAt: detail.receivedAt },
    actor.id,
  )
  if (result !== 'handed_over') setResponseStatus(event, result === 'not_found' ? 404 : 503)
  return result === 'handed_over' ? { ok: true } : { ok: false, error: result }
})
