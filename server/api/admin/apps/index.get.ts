import { defineEventHandler } from 'h3'
import { listClients } from '../../../identity/provider/clients'
import { requirePermission } from '../../../utils/auth/actor'
import { appSummary, appsStore, groupChoices } from '../../../utils/admin/apps'

/**
 * Every registered app, and the groups that can be chosen for one (#233).
 * No secrets: only their first characters, to tell them apart.
 */
export default defineEventHandler(async (event) => {
  requirePermission(event, 'apps.manage')
  const { store } = await appsStore(event)
  const clients = await listClients(store)
  return { ok: true, apps: clients.map(appSummary), groups: await groupChoices(store) }
})
