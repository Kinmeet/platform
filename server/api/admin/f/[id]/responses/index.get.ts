import { defineEventHandler } from 'h3'
import { readableForm } from '../../../../../forms/access'
import { listResponses } from '../../../../../forms/responses'
import { useDb } from '../../../../../utils/db/env'

/** A form's responses, newest first: ids, stages and dates only (#173). Audited. */
export default defineEventHandler(async (event) => {
  const { actor, form } = await readableForm(event, 'submissions.read')
  return { ok: true, responses: await listResponses(useDb(event), form.id, actor.id) }
})
