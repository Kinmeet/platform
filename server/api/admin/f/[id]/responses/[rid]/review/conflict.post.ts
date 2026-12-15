import { defineEventHandler, setResponseStatus } from 'h3'
import { readableForm, responseOf } from '../../../../../../../forms/access'
import { REVIEW_STATUS, declareConflict } from '../../../../../../../forms/reviews'
import { useDb } from '../../../../../../../utils/db/env'

/**
 * A reviewer declares a conflict of interest on a response (#173). What they wrote in the round
 * goes, and from now on they are refused the response.
 */
export default defineEventHandler(async (event) => {
  const { actor, form } = await readableForm(event, 'submissions.read')
  const { id, version } = await responseOf(event, form, actor)
  const result = await declareConflict(useDb(event), version.definition, id, actor)
  if (result !== 'saved') setResponseStatus(event, REVIEW_STATUS[result])
  return result === 'saved' ? { ok: true } : { ok: false, error: result }
})
