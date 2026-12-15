import { defineEventHandler, readBody, setResponseStatus } from 'h3'
import { readableForm, responseOf } from '../../../../../../forms/access'
import { REVIEW_STATUS, saveReview } from '../../../../../../forms/reviews'
import { useDb } from '../../../../../../utils/db/env'

/**
 * A reviewer hands in or changes their review of a response: `{ vote }` or `{ scores }`, with an
 * optional `comment` (#173). Only while the round is open and not released.
 */
export default defineEventHandler(async (event) => {
  const { actor, form } = await readableForm(event, 'submissions.read')
  const { id, version } = await responseOf(event, form, actor)
  const body = ((await readBody(event)) ?? {}) as Record<string, unknown>
  const result = await saveReview(useDb(event), version.definition, id, actor, {
    vote: body.vote,
    scores: body.scores,
    comment: body.comment,
  })
  if (result !== 'saved') setResponseStatus(event, REVIEW_STATUS[result])
  return result === 'saved' ? { ok: true } : { ok: false, error: result }
})
