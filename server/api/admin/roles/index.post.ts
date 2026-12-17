import { defineEventHandler, readBody, setResponseStatus } from 'h3'
import { requirePermission } from '../../../utils/auth/actor'
import { useDb } from '../../../utils/db/env'
import { createRole } from '../../../volunteer-roles/store'

/** A new draft volunteer role: `{ slug, title }` (ADR-0020). Drafts show in the admin only. */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'volunteer_roles.edit')
  const body = ((await readBody(event)) ?? {}) as Record<string, unknown>
  const result = await createRole(useDb(event), { slug: body.slug, title: body.title }, actor.id)
  setResponseStatus(event, result.ok ? 201 : result.error === 'slug_taken' ? 409 : 422)
  return result
})
