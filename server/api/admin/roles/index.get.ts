import { defineEventHandler } from 'h3'
import { requirePermission } from '../../../utils/auth/actor'
import { useDb } from '../../../utils/db/env'
import { applicationForm, listRoles } from '../../../volunteer-roles/store'

/**
 * Every volunteer role, drafts too, in order, with whether its application form exists and is
 * published (ADR-0020). Needs `volunteer_roles.edit`. `mayPublish` says whether this person may
 * change what the public site shows, so the page offers only what they can do; every change is
 * checked again on the server.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'volunteer_roles.edit')
  const db = useDb(event)
  const roles = await listRoles(db)
  const forms = await Promise.all(roles.map((role) => applicationForm(db, role.slug)))
  return {
    ok: true as const,
    mayPublish: actor.permissions.has('volunteer_roles.publish'),
    roles: roles.map((role, index) => ({ ...role, form: forms[index] ?? null })),
  }
})
