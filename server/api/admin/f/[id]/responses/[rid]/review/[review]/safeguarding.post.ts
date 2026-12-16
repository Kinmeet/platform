import { defineEventHandler, getRouterParam, setResponseStatus } from 'h3'
import { readableForm, refuse, responseOf, useSealedDb } from '../../../../../../../../forms/access'
import { reviewCommentContent } from '../../../../../../../../forms/responses'
import { visibleComment } from '../../../../../../../../forms/reviews'
import { handOverReviewCommentFromEvent } from '../../../../../../../../safeguarding/handover'
import { requirePermission } from '../../../../../../../../utils/auth/actor'

/**
 * "Pass to safeguarding" for one reviewer comment (SG6, Ezra on #196): moves the comment into the
 * encrypted interim store and blanks it here, on any form. Only a comment this person can see:
 * their own, or one the round shows them by name. The review keeps its vote or marks.
 */
export default defineEventHandler(async (event) => {
  const { form } = await readableForm(event, 'submissions.read', { stillAllowed: true })
  const actor = requirePermission(event, 'safeguarding.hand_over')
  const { id, version } = await responseOf(event, form, actor)
  const reviewId = getRouterParam(event, 'review') ?? ''
  const comment = await visibleComment(
    await useSealedDb(event),
    version.definition,
    id,
    reviewId,
    actor,
  )
  if (!comment) refuse(404, 'not_found')
  const result = await handOverReviewCommentFromEvent(
    event,
    {
      id: comment.id,
      content: reviewCommentContent(form, id, comment),
      receivedAt: comment.at,
      comment: comment.comment,
      stored: comment.stored,
    },
    actor,
  )
  if (result !== 'handed_over') setResponseStatus(event, result === 'not_found' ? 404 : 503)
  return result === 'handed_over' ? { ok: true } : { ok: false, error: result }
})
