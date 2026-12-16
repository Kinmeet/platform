import { defineEventHandler, getRouterParam, readBody, setResponseStatus } from 'h3'
import { requirePermission } from '../../../../utils/auth/actor'
import { useDb } from '../../../../utils/db/env'
import { changesLiveSite, moveRole, neighbour } from '../../../../volunteer-roles/store'

/**
 * Moves a volunteer role one place up or down the list: `{ direction: 'up' | 'down' }` (ADR-0020).
 * If either of the two roles shows on the public site, the order there changes, so it needs
 * `volunteer_roles.publish` and a fresh passkey.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'volunteer_roles.edit')
  const db = useDb(event)
  const body = ((await readBody(event)) ?? {}) as Record<string, unknown>
  if (body.direction !== 'up' && body.direction !== 'down') {
    setResponseStatus(event, 422)
    return { ok: false, error: 'invalid' }
  }
  const pair = await neighbour(db, getRouterParam(event, 'id') ?? '', body.direction)
  if (!pair) {
    setResponseStatus(event, 404)
    return { ok: false, error: 'not_found' }
  }
  if (changesLiveSite(pair.role) || changesLiveSite(pair.other))
    requirePermission(event, 'volunteer_roles.publish', { fresh: true })
  const result = await moveRole(db, pair, actor.id)
  if (!result.ok) setResponseStatus(event, result.error === 'changed' ? 409 : 422)
  return result
})
