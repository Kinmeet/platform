import { defineEventHandler, readBody, setResponseStatus } from 'h3'
import { z } from 'zod'
import { MAX_REDIRECT_URIS, registerClient } from '../../../identity/provider/clients'
import { nowSeconds } from '../../../identity/store'
import { requirePermission } from '../../../utils/auth/actor'
import { appsStore, auditApp, refusal } from '../../../utils/admin/apps'

const body = z
  .object({
    name: z.string().max(200),
    redirectUris: z.array(z.string().max(600)).min(1).max(MAX_REDIRECT_URIS),
    confidential: z.boolean(),
    allowedRoles: z.array(z.string().max(64)).max(20).default([]),
    allowedGroups: z.array(z.string().max(64)).max(50).default([]),
  })
  .strict()

/**
 * Registers an app (#233), switched off. Needs `apps.manage` and a fresh passkey, because
 * an app can then ask for people's sign-ins. Its secret, for a confidential
 * app, is in this answer and nowhere else: only its hash is kept.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'apps.manage', { fresh: true })
  const parsed = body.safeParse(await readBody(event).catch(() => null))
  if (!parsed.success) {
    setResponseStatus(event, 422)
    return { ok: false, error: 'invalid' }
  }
  const { store } = await appsStore(event)
  const now = nowSeconds()
  let registered
  try {
    // A new app starts switched off, so its access can be set before anyone signs in to it.
    registered = await registerClient(
      store,
      { ...parsed.data, disabled: true },
      actor.id,
      now,
      auditApp(store, 'register_oidc_client', actor.id, now),
    )
  } catch (error) {
    refusal(error)
  }
  setResponseStatus(event, 201)
  return {
    ok: true,
    id: registered.id,
    clientId: registered.clientId,
    clientSecret: registered.clientSecret,
  }
})
