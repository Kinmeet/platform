import { defineEventHandler, readBody, setResponseStatus } from 'h3'
import { createForm } from '../../../forms/store'
import { requirePermission } from '../../../utils/auth/actor'
import { useDb } from '../../../utils/db/env'

/** A new form with a blank draft: `{ slug, settings }` (#173). */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'forms.create')
  const body = ((await readBody(event)) ?? {}) as Record<string, unknown>
  const result = await createForm(
    useDb(event),
    { slug: body.slug, settings: body.settings },
    actor.id,
  )
  setResponseStatus(event, result.ok ? 201 : result.error === 'slug_taken' ? 409 : 422)
  return result
})
