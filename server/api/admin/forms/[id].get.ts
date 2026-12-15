import { defineEventHandler, getRouterParam, setResponseHeader, setResponseStatus } from 'h3'
import { requirePermission } from '../../../utils/auth/actor'
import { getForm } from '../../../utils/db/form-admin'
import { useDb } from '../../../utils/db/env'

/** One form: its current version, its draft and its version history (#160). Behind the admin sign-in (#174). */
export default defineEventHandler(async (event) => {
  requirePermission(event, 'forms.edit')
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const detail = await getForm(useDb(event), getRouterParam(event, 'id') ?? '')
  if (detail === null) {
    setResponseStatus(event, 404)
    return { ok: false, error: 'not_found' }
  }
  return { ok: true, ...detail }
})
