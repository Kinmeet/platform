import { defineEventHandler, setResponseHeader } from 'h3'
import { requirePermission } from '../../utils/auth/actor'
import { listForms } from '../../utils/db/form-admin'
import { useDb } from '../../utils/db/env'

/** Every form, with its settings and no submissions (#160). Behind the admin sign-in (#174). */
export default defineEventHandler(async (event) => {
  requirePermission(event, 'forms.edit')
  setResponseHeader(event, 'Cache-Control', 'no-store')
  return { forms: await listForms(useDb(event)) }
})
