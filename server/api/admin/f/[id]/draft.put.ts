import { defineEventHandler, getRouterParam, readBody, setResponseStatus } from 'h3'
import { saveDraft } from '../../../../forms/store'
import { requirePermission } from '../../../../utils/auth/actor'
import { useDb } from '../../../../utils/db/env'

/** Saves the draft: `{ revision, definition, settings }` (#173). */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'forms.edit')
  const body = ((await readBody(event)) ?? {}) as Record<string, unknown>
  const result = await saveDraft(
    useDb(event),
    getRouterParam(event, 'id') ?? '',
    { revision: body.revision, definition: body.definition, settings: body.settings },
    actor.id,
  )
  if (!result.ok)
    setResponseStatus(
      event,
      { not_found: 404, invalid: 422, changed: 409, pending: 409 }[result.error],
    )
  return result
})
