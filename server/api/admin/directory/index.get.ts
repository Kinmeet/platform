import { defineEventHandler, setResponseHeader, setResponseStatus } from 'h3'
import { readDirectory } from '../../../identity/directory'
import { identityStoreFromEnv } from '../../../identity/store'
import { requirePermission } from '../../../utils/auth/actor'
import { authEnv } from '../../../utils/auth/config'
import { auditLogDeleteAfter } from '../../../utils/retention'

/**
 * The volunteer directory (#234): active colleagues by community name, with
 * their roles and groups, and every group with its managers, members and
 * nested groups. Nothing else about anyone (firm rule 3, P3). Needs
 * `directory.read`.
 *
 * Every read is audited first, as `view_directory` with the reader's opaque
 * id and no target row (Ezra, #334): it shows who holds which role. If the
 * entry can't be written, nothing is read.
 */
export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const actor = requirePermission(event, 'directory.read')
  const env = authEnv(event)
  const store = await identityStoreFromEnv(env)
  if (!store || !env.DB) {
    console.error(JSON.stringify({ code: 'directory_unavailable' }))
    setResponseStatus(event, 503)
    return { ok: false, error: 'unavailable' }
  }
  const now = Math.floor(Date.now() / 1000)
  await env.DB.prepare(
    `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
     VALUES (?, ?, ?, 'view_directory', 'people', NULL, ?)`,
  )
    .bind(crypto.randomUUID(), now, actor.id, auditLogDeleteAfter(now))
    .run()
  const directory = await readDirectory(store, now)
  return { ok: true, people: directory.people, groups: directory.groups }
})
