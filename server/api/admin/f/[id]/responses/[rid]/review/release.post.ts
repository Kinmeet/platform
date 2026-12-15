import { defineEventHandler, setResponseStatus } from 'h3'
import { readableForm, responseOf } from '../../../../../../../forms/access'
import { releaseRound } from '../../../../../../../forms/reviews'
import { useDb } from '../../../../../../../utils/db/env'

/**
 * Releases a response's reviews (#173): its reviewers see the result, and no review changes. Only
 * somebody who may decide, and has no conflict of interest on it.
 */
export default defineEventHandler(async (event) => {
  const { actor, form } = await readableForm(event, 'submissions.decide')
  const { id, version } = await responseOf(event, form, actor)
  const result = await releaseRound(useDb(event), version.definition, id, actor)
  if (result !== 'released')
    setResponseStatus(
      event,
      { not_found: 404, forbidden: 403, conflicted: 403, closed: 409 }[result],
    )
  return result === 'released' ? { ok: true } : { ok: false, error: result }
})
