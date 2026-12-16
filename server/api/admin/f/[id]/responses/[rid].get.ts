import { defineEventHandler } from 'h3'
import { readableForm, refuse, responseOf, useSealedDb } from '../../../../../forms/access'
import { readResponse, retentionBaseOf } from '../../../../../forms/responses'
import { roundView } from '../../../../../forms/reviews'

/**
 * One response with the version it was given on, so its answers keep the labels they were asked
 * under (#173), the P3 event its keeping time counts from, and what this person may see of its
 * review. Audited before anything is returned. Somebody with a conflict of interest gets a 403.
 */
export default defineEventHandler(async (event) => {
  const { actor, form } = await readableForm(event, 'submissions.read')
  const sdb = await useSealedDb(event)
  const { id, version } = await responseOf(event, form, actor)
  const response = await readResponse(sdb, form.id, id, actor.id)
  if (!response) refuse(404, 'not_found')
  return {
    ok: true,
    response,
    version: {
      number: version.number,
      definition: version.definition,
      retentionBase: retentionBaseOf(version),
    },
    review: await roundView(sdb, version.definition, id, actor),
  }
})
