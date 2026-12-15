import { defineEventHandler } from 'h3'
import { listForms } from '../../../forms/store'
import { requirePermission } from '../../../utils/auth/actor'
import { useDb } from '../../../utils/db/env'

/** Every ADR-0011 form, for the builder's list (#173). Names and states only, no responses. */
export default defineEventHandler(async (event) => {
  requirePermission(event, 'forms.edit')
  return { ok: true, forms: await listForms(useDb(event)) }
})
