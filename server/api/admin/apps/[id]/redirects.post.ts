import { defineEventHandler, getRouterParam, readBody, setResponseStatus } from 'h3'
import { z } from 'zod'
import { MAX_REDIRECT_URIS, setRedirectUris } from '../../../../identity/provider/clients'
import { nowSeconds } from '../../../../identity/store'
import { requirePermission } from '../../../../utils/auth/actor'
import { appsStore, auditApp, refusal } from '../../../../utils/admin/apps'

const body = z
  .object({ redirectUris: z.array(z.string().max(600)).min(1).max(MAX_REDIRECT_URIS) })
  .strict()

/**
 * Replaces an app's redirect addresses, with the same checks as registering
 * it. A code already sent to an address that is taken off can't be swapped at
 * that address any more. Needs `apps.manage` and a fresh passkey; the change
 * and its audit entry are written together or not at all.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'apps.manage', { fresh: true })
  const id = getRouterParam(event, 'id') ?? ''
  const parsed = body.safeParse(await readBody(event).catch(() => null))
  if (!parsed.success) {
    setResponseStatus(event, 422)
    return { ok: false, error: 'invalid' }
  }
  const { store } = await appsStore(event)
  const now = nowSeconds()
  try {
    await setRedirectUris(
      store,
      id,
      parsed.data.redirectUris,
      now,
      auditApp(store, 'change_oidc_client_redirects', actor.id, now),
    )
  } catch (error) {
    refusal(error)
  }
  return { ok: true }
})
