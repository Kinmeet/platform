import { defineEventHandler, getRouterParam, readBody, setResponseStatus } from 'h3'
import { z } from 'zod'
import { setClientDisabled } from '../../../../identity/provider/clients'
import { nowSeconds } from '../../../../identity/store'
import { requirePermission } from '../../../../utils/auth/actor'
import { appsStore, auditApp, refusal } from '../../../../utils/admin/apps'

const body = z.object({ on: z.boolean() }).strict()

/**
 * Switches an app on or off. Switching off refuses new sign-ins and ends its
 * codes and refresh tokens, so everyone is out of it within 15 minutes (the
 * life of an access token) and switching on again brings no old session back.
 * Its settings and secret are kept. Needs
 * `apps.manage` and a fresh passkey; the change and its audit entry are
 * written together or not at all.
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
  const action = parsed.data.on ? 'switch_on_oidc_client' : 'switch_off_oidc_client'
  try {
    await setClientDisabled(store, id, !parsed.data.on, now, auditApp(store, action, actor.id, now))
  } catch (error) {
    refusal(error)
  }
  return { ok: true }
})
