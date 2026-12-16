import { defineEventHandler } from 'h3'
import { listForms } from '../../../forms/store'
import { requirePermission } from '../../../utils/auth/actor'
import { useDb } from '../../../utils/db/env'

/**
 * Every ADR-0011 form, for the builder's list (#173) and the admin areas (#321): names, states,
 * purposes and counts only, never a response or an answer.
 */
export default defineEventHandler(async (event) => {
  requirePermission(event, 'forms.edit')
  return { ok: true, forms: await listForms(useDb(event)) }
})
