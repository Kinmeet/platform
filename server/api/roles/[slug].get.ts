import { defineEventHandler, getRouterParam, setResponseHeader, setResponseStatus } from 'h3'
import type { OpenRole } from '../../../shared/volunteer-roles'
import { useDb } from '../../utils/db/env'
import { logFormCode } from '../../utils/forms/handler'
import { openRole } from '../../volunteer-roles/store'

/**
 * An open volunteer role with its page (ADR-0020), for the role page and its application. A draft,
 * listed or unknown role answers 404, so a role has a page only once it is open.
 */
export default defineEventHandler(
  async (
    event,
  ): Promise<{ ok: true; role: OpenRole } | { ok: false; error: 'not_found' | 'unavailable' }> => {
    setResponseHeader(event, 'Cache-Control', 'no-store')
    const slug = (getRouterParam(event, 'slug') ?? '').toLowerCase()
    try {
      const role = await openRole(useDb(event), slug)
      if (role) return { ok: true, role }
      setResponseStatus(event, 404)
      return { ok: false, error: 'not_found' }
    } catch {
      logFormCode('volunteer_role_read_unavailable')
      setResponseStatus(event, 503)
      return { ok: false, error: 'unavailable' }
    }
  },
)
