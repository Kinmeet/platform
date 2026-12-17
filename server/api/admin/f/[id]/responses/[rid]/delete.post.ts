import { defineEventHandler, getRouterParam, setResponseStatus } from 'h3'
import { readableForm, refuse } from '../../../../../../forms/access'
import { isConflicted } from '../../../../../../forms/reviews'
import { deleteResponse } from '../../../../../../forms/responses'
import { requirePermission } from '../../../../../../utils/auth/actor'
import { useDb } from '../../../../../../utils/db/env'

/**
 * Deletes a response now, before its date (#173). Needs a fresh passkey check. Audited. Somebody
 * with a conflict of interest on it may not; anyone else who may delete still can (Nadia, #196).
 */
export default defineEventHandler(async (event) => {
  const { form } = await readableForm(event, 'submissions.read', { stillAllowed: true })
  const actor = requirePermission(event, 'submissions.delete', { fresh: true })
  const db = useDb(event)
  const id = getRouterParam(event, 'rid') ?? ''
  if (await isConflicted(db, id, actor.id)) refuse(403, 'conflicted')
  const done = await deleteResponse(db, form.id, id, actor.id)
  if (!done) setResponseStatus(event, 404)
  return done ? { ok: true } : { ok: false, error: 'not_found' }
})
