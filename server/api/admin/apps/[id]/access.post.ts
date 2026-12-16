import { defineEventHandler, getRouterParam, readBody, setResponseStatus } from 'h3'
import { z } from 'zod'
import { setClientAccess } from '../../../../identity/provider/clients'
import { nowSeconds } from '../../../../identity/store'
import { requirePermission } from '../../../../utils/auth/actor'
import { appsStore, auditApp, refusal } from '../../../../utils/admin/apps'

const body = z
  .object({
    allowedRoles: z.array(z.string().max(64)).max(20),
    allowedGroups: z.array(z.string().max(64)).max(50),
  })
  .strict()

/**
 * Replaces who may use an app: its roles and groups, both empty for anyone
 * who can sign in. Someone it no longer allows is refused at their next
 * token refresh, so within 15 minutes. Needs `apps.manage` and a fresh
 * passkey; the change and its audit entry are written together or not at all.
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
    await setClientAccess(
      store,
      id,
      parsed.data,
      now,
      auditApp(store, 'change_oidc_client_access', actor.id, now),
    )
  } catch (error) {
    refusal(error)
  }
  return { ok: true }
})
