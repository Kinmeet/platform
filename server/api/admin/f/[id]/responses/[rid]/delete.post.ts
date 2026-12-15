import { defineEventHandler, getRouterParam, setResponseStatus } from 'h3'
import { readableForm } from '../../../../../../forms/access'
import { deleteResponse } from '../../../../../../forms/responses'
import { requirePermission } from '../../../../../../utils/auth/actor'
import { useDb } from '../../../../../../utils/db/env'

/** Deletes a response now, before its date (#173). Needs a fresh passkey check. Audited. */
export default defineEventHandler(async (event) => {
  const { form } = await readableForm(event, 'submissions.read', { stillAllowed: true })
  const actor = requirePermission(event, 'submissions.delete', { fresh: true })
  const done = await deleteResponse(
    useDb(event),
    form.id,
    getRouterParam(event, 'rid') ?? '',
    actor.id,
  )
  if (!done) setResponseStatus(event, 404)
  return done ? { ok: true } : { ok: false, error: 'not_found' }
})
