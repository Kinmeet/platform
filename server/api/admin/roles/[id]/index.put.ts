import { defineEventHandler, getRouterParam, readBody, setResponseStatus } from 'h3'
import { requirePermission } from '../../../../utils/auth/actor'
import { useDb } from '../../../../utils/db/env'
import { changesLiveSite, findRole, saveRole } from '../../../../volunteer-roles/store'

/**
 * Saves a volunteer role's words: `{ revision, content }` (ADR-0020). A draft needs
 * `volunteer_roles.edit`; a listed or open role changes the public site at once, so it needs
 * `volunteer_roles.publish` and a fresh passkey too. A status change bumps the revision, so a role
 * that left draft after this check is refused as changed.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'volunteer_roles.edit')
  const db = useDb(event)
  const id = getRouterParam(event, 'id') ?? ''
  const role = await findRole(db, id)
  if (!role) {
    setResponseStatus(event, 404)
    return { ok: false, error: 'not_found' }
  }
  if (changesLiveSite(role)) requirePermission(event, 'volunteer_roles.publish', { fresh: true })
  const body = ((await readBody(event)) ?? {}) as Record<string, unknown>
  const result = await saveRole(
    db,
    id,
    { revision: body.revision, content: body.content },
    actor.id,
  )
  if (!result.ok)
    setResponseStatus(
      event,
      result.error === 'not_found' ? 404 : result.error === 'changed' ? 409 : 422,
    )
  return result
})
