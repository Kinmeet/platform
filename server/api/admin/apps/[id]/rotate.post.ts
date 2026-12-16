import { defineEventHandler, getRouterParam } from 'h3'
import { rotateClientSecret } from '../../../../identity/provider/clients'
import { nowSeconds } from '../../../../identity/store'
import { requirePermission } from '../../../../utils/auth/actor'
import { appsStore, auditApp, refusal } from '../../../../utils/admin/apps'

/**
 * Replaces an app's secret (#233). The old one stops working at once. Needs
 * `apps.manage` and a fresh passkey. The new secret is in this answer only,
 * and the change and its audit entry are written together or not at all.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'apps.manage', { fresh: true })
  const id = getRouterParam(event, 'id') ?? ''
  const { store } = await appsStore(event)
  const now = nowSeconds()
  let secret: string
  try {
    secret = await rotateClientSecret(
      store,
      id,
      now,
      auditApp(store, 'rotate_oidc_client_secret', actor.id, now),
    )
  } catch (error) {
    refusal(error)
  }
  return { ok: true, clientSecret: secret }
})
