import { defineEventHandler } from 'h3'
import { listForms } from '../../../forms/store'
import { requireAnyPermission } from '../../../utils/auth/actor'
import { useDb } from '../../../utils/db/env'

/**
 * The ADR-0011 forms, for the builder's list (#173). Names and states only, no responses. Someone
 * who reviews without editing (`forms.review`, #165) sees only the forms waiting for a second
 * approver. `canCreate` tells the screen whether to offer a new form.
 */
export default defineEventHandler(async (event) => {
  const actor = requireAnyPermission(event, ['forms.edit', 'forms.review'])
  const pendingOnly = !actor.permissions.has('forms.edit')
  return {
    ok: true,
    canCreate: actor.permissions.has('forms.create'),
    forms: await listForms(useDb(event), { pendingOnly }),
  }
})
