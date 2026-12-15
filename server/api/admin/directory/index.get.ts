import { defineEventHandler, setResponseHeader, setResponseStatus } from 'h3'
import { readDirectory } from '../../../identity/directory'
import { identityStoreFromEnv } from '../../../identity/store'
import { requirePermission } from '../../../utils/auth/actor'
import { authEnv } from '../../../utils/auth/config'

/**
 * The volunteer directory (#234): active colleagues by community name, with
 * their roles and groups, and every group with its managers, members and
 * nested groups. Nothing else about anyone (firm rule 3, P3). Needs
 * `directory.read`, which every P4 role but the developer's has.
 */
export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  requirePermission(event, 'directory.read')
  const store = await identityStoreFromEnv(authEnv(event))
  if (!store) {
    console.error(JSON.stringify({ code: 'directory_unavailable' }))
    setResponseStatus(event, 503)
    return { ok: false, error: 'unavailable' }
  }
  const directory = await readDirectory(store)
  return { ok: true, people: directory.people, groups: directory.groups }
})
