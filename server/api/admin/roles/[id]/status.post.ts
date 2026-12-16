import { defineEventHandler, getRouterParam, readBody, setResponseStatus } from 'h3'
import { ROLE_STATUSES, type RoleStatus } from '../../../../../shared/volunteer-roles'
import { requirePermission } from '../../../../utils/auth/actor'
import { useDb } from '../../../../utils/db/env'
import { changesLiveSite, findRole, setRoleStatus } from '../../../../volunteer-roles/store'

/**
 * Lists, opens or takes a volunteer role back to draft: `{ revision, status }` (ADR-0020). Anything
 * that shows on, or leaves, the public site needs `volunteer_roles.publish` and a fresh passkey.
 * The store writes against the role this route checked, so a later change comes back as changed.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'volunteer_roles.edit')
  const db = useDb(event)
  const id = getRouterParam(event, 'id') ?? ''
  const body = ((await readBody(event)) ?? {}) as Record<string, unknown>
  const role = await findRole(db, id)
  if (!role) {
    setResponseStatus(event, 404)
    return { ok: false, error: 'not_found' }
  }
  const to = ROLE_STATUSES.includes(body.status as RoleStatus)
    ? (body.status as RoleStatus)
    : 'open'
  if (changesLiveSite(role, to))
    requirePermission(event, 'volunteer_roles.publish', { fresh: true })
  const result = await setRoleStatus(
    db,
    role,
    { revision: body.revision, status: body.status },
    actor.id,
  )
  if (!result.ok)
    setResponseStatus(
      event,
      result.error === 'not_found' ? 404 : result.error === 'changed' ? 409 : 422,
    )
  return result
})
