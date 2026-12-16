import { defineEventHandler, getRouterParam } from 'h3'
import { requirePermission } from '../../../../utils/auth/actor'
import { appsStore } from '../../../../utils/admin/apps'
import { rawD1 } from '../../../../identity/store'

/** How many of an app's latest changes the page shows. */
const LATEST = 20

/**
 * An app's latest changes from the audit log: what was done and when, never
 * who (the log keeps an opaque actor id, and naming people here would make
 * this an audited read of personal data). Needs `apps.manage`.
 */
export default defineEventHandler(async (event) => {
  requirePermission(event, 'apps.manage')
  const id = getRouterParam(event, 'id') ?? ''
  const { store } = await appsStore(event)
  const { results } = await rawD1(store)
    .prepare(
      `SELECT action, at FROM audit_log
       WHERE target_table = 'oidc_clients' AND target_id = ?
       ORDER BY at DESC, id LIMIT ?`,
    )
    .bind(id, LATEST)
    .all<{ action: string; at: number }>()
  return { ok: true, changes: results }
})
