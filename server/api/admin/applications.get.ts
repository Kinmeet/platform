import { defineEventHandler } from 'h3'
import { applicationsOverview } from '../../forms/applications'
import { requirePermission } from '../../utils/auth/actor'
import { useDb } from '../../utils/db/env'

/**
 * The applications page (#321): every application form, named by the volunteer role that shares
 * its address, with its counts, and the roles with no form yet. Needs `forms.edit`, as the forms
 * list does, and gives counts and dates only, never an answer. `canCreate` and `canEditRoles` tell
 * the page what to offer; every change is checked again on its own route.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'forms.edit')
  return {
    ok: true as const,
    canCreate: actor.permissions.has('forms.create'),
    canEditRoles: actor.permissions.has('volunteer_roles.edit'),
    ...(await applicationsOverview(useDb(event))),
  }
})
