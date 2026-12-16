import { defineEventHandler, setResponseHeader, setResponseStatus } from 'h3'
import type { ListedRole } from '../../../shared/volunteer-roles'
import { useDb } from '../../utils/db/env'
import { logFormCode } from '../../utils/forms/handler'
import { publicRoles } from '../../volunteer-roles/store'

/**
 * The listed and open volunteer roles, as cards, in order (ADR-0020): for the home page and the
 * roles list. Only the words a visitor reads; drafts never leave the admin.
 */
export default defineEventHandler(
  async (
    event,
  ): Promise<{ ok: true; roles: ListedRole[] } | { ok: false; error: 'unavailable' }> => {
    setResponseHeader(event, 'Cache-Control', 'no-store')
    try {
      return { ok: true, roles: await publicRoles(useDb(event)) }
    } catch {
      logFormCode('volunteer_roles_read_unavailable')
      setResponseStatus(event, 503)
      return { ok: false, error: 'unavailable' }
    }
  },
)
