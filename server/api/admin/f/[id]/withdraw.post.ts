import { defineEventHandler, getRouterParam, setResponseStatus } from 'h3'
import { withdraw } from '../../../../forms/store'
import { requirePermission } from '../../../../utils/auth/actor'
import { useDb } from '../../../../utils/db/env'

/** Takes a version waiting for approval back to draft, so it can be changed (#173). Audited. */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'forms.edit')
  const done = await withdraw(useDb(event), getRouterParam(event, 'id') ?? '', actor.id)
  if (!done) setResponseStatus(event, 409)
  return done ? { ok: true } : { ok: false, error: 'not_pending' }
})
