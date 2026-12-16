import { defineEventHandler, getRouterParam } from 'h3'
import { removeClient } from '../../../../identity/provider/clients'
import { nowSeconds } from '../../../../identity/store'
import { requirePermission } from '../../../../utils/auth/actor'
import { appsStore, auditApp, refusal } from '../../../../utils/admin/apps'

/**
 * Removes an app (#233). Its codes and refresh tokens go with it, so nobody
 * stays signed in to it past their current 15-minute token. It can't be
 * undone, so it needs `apps.manage` and a fresh passkey. The removal and its
 * audit entry are written together or not at all.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'apps.manage', { fresh: true })
  const id = getRouterParam(event, 'id') ?? ''
  const { store } = await appsStore(event)
  try {
    await removeClient(store, id, auditApp(store, 'remove_oidc_client', actor.id, nowSeconds()))
  } catch (error) {
    refusal(error)
  }
  return { ok: true }
})
