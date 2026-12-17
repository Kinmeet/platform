import { defineEventHandler, getRouterParam, setResponseStatus } from 'h3'
import { readableForm, refuse, useSealedDb } from '../../../../../../forms/access'
import { mailOf } from '../../../../../../forms/hello-replies'
import { canHandOver, handoverContent, readResponse } from '../../../../../../forms/responses'
import { reviewCommentsFor } from '../../../../../../forms/reviews'
import { versionById } from '../../../../../../forms/store'
import { handOverResponseFromEvent } from '../../../../../../safeguarding/handover'
import { requirePermission } from '../../../../../../utils/auth/actor'
import { useDb } from '../../../../../../utils/db/env'

/**
 * "Pass to safeguarding" (SG6): moves the response into the encrypted interim store and deletes
 * it here, with its answers, moves, reviews and mail (#173). Reviewers' comments and the replies go
 * across with the answers (Ezra, #196 and #411). Any reader of a form with free text can.
 */
export default defineEventHandler(async (event) => {
  const { form } = await readableForm(event, 'submissions.read', { stillAllowed: true })
  const actor = requirePermission(event, 'safeguarding.hand_over')
  const db = useDb(event)
  const sdb = await useSealedDb(event)
  const id = getRouterParam(event, 'rid') ?? ''
  // Read to encrypt, not to show: no `view_form_response` entry, which would sit in the same second
  // as `pass_to_safeguarding` and link the item's id back to this response (Ezra, #264).
  const detail = await readResponse(sdb, form.id, id, actor.id, undefined, { audit: false })
  const version = detail ? await versionById(db, detail.versionId) : null
  if (!detail || !version) refuse(404, 'not_found')
  if (!canHandOver(version)) refuse(409, 'no_free_text')
  const result = await handOverResponseFromEvent(
    event,
    {
      id,
      content: handoverContent(
        form,
        version,
        detail,
        await reviewCommentsFor(sdb, id),
        await mailOf(sdb, id, []),
      ),
      receivedAt: detail.receivedAt,
    },
    actor,
  )
  if (result !== 'handed_over') setResponseStatus(event, result === 'not_found' ? 404 : 503)
  return result === 'handed_over' ? { ok: true } : { ok: false, error: result }
})
