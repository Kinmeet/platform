import { defineEventHandler, getQuery } from 'h3'
import { readableForm } from '../../../../../forms/access'
import { listResponses } from '../../../../../forms/responses'
import { useDb } from '../../../../../utils/db/env'

/**
 * A form's responses, newest first, a page at a time: ids, stages and dates only (#173). `before`
 * is the `next` cursor of the page before; the last page has `next: null` (#226). Audited.
 */
export default defineEventHandler(async (event) => {
  const { actor, form } = await readableForm(event, 'submissions.read')
  const { before } = getQuery(event)
  const page = await listResponses(useDb(event), form.id, actor.id, undefined, { before })
  return { ok: true, ...page }
})
