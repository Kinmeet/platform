import { defineEventHandler, setResponseHeader } from 'h3'
import { waitingFor } from '../../../forms/reviews'
import { requirePermission } from '../../../utils/auth/actor'
import { useDb } from '../../../utils/db/env'

/**
 * The reviews this person is asked for now, oldest first (#173). Names the form and when each
 * response arrived, never an answer.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'submissions.read')
  setResponseHeader(event, 'Cache-Control', 'no-store')
  return { ok: true, reviews: await waitingFor(useDb(event), actor) }
})
