import { defineEventHandler, getRouterParam, setResponseStatus } from 'h3'
import { requirePermission } from '../../../../utils/auth/actor'
import { useDb } from '../../../../utils/db/env'
import { deleteRole } from '../../../../volunteer-roles/store'

/**
 * Deletes a draft volunteer role (ADR-0020). A listed or open role is refused: take it back to
 * draft first, which needs the publishing permission. A role with an application form is refused
 * as `form_exists`, because deleting it would stop holding that form back from `/f/<slug>`.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'volunteer_roles.edit')
  const result = await deleteRole(useDb(event), getRouterParam(event, 'id') ?? '', actor.id)
  if (!result.ok) setResponseStatus(event, result.error === 'not_found' ? 404 : 409)
  return result
})
