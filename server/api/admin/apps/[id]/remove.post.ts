import { defineEventHandler, getRouterParam } from 'h3'
import { removeClient } from '../../../../identity/provider/clients'
import { nowSeconds } from '../../../../identity/store'
import { requirePermission } from '../../../../utils/auth/actor'
import { appsStore, auditApp, refusal } from '../../../../utils/admin/apps'

/**
 * Removes an app (#233). Its codes and refresh tokens go with it, so nobody
 * stays signed in to it past their current 15-minute token. Needs
 * `apps.manage`. The audit entry keeps the removed row's id.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'apps.manage')
  const id = getRouterParam(event, 'id') ?? ''
  const { store, db } = await appsStore(event)
  try {
    await removeClient(store, id)
  } catch (error) {
    refusal(error)
  }
  await auditApp(db, 'remove_oidc_client', id, actor.id, nowSeconds())
  return { ok: true }
})
