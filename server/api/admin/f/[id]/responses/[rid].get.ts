import { defineEventHandler, getRouterParam } from 'h3'
import { readableForm, refuse } from '../../../../../forms/access'
import { readResponse } from '../../../../../forms/responses'
import { versionById } from '../../../../../forms/store'
import { useDb } from '../../../../../utils/db/env'

/**
 * One response with the version it was given on, so its answers keep the labels they were asked
 * under (#173). Audited before anything is returned.
 */
export default defineEventHandler(async (event) => {
  const { actor, form } = await readableForm(event, 'submissions.read')
  const db = useDb(event)
  const response = await readResponse(db, form.id, getRouterParam(event, 'rid') ?? '', actor.id)
  if (!response) refuse(404, 'not_found')
  const version = await versionById(db, response.versionId)
  return {
    ok: true,
    response,
    version: version && { number: version.number, definition: version.definition },
  }
})
