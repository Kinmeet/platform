import { defineEventHandler, getRouterParam, setResponseStatus } from 'h3'
import { requirePermission } from '../../../../utils/auth/actor'
import { useDb } from '../../../../utils/db/env'
import { applicationForm, findRole } from '../../../../volunteer-roles/store'

/** One volunteer role to edit, with its application form's state (ADR-0020). */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'volunteer_roles.edit')
  const db = useDb(event)
  const role = await findRole(db, getRouterParam(event, 'id') ?? '')
  if (!role) {
    setResponseStatus(event, 404)
    return { ok: false as const, error: 'not_found' as const }
  }
  return {
    ok: true as const,
    mayPublish: actor.permissions.has('volunteer_roles.publish'),
    role: { ...role, form: await applicationForm(db, role.slug) },
  }
})
