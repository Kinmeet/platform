/**
 * Registered apps: the clients of the platform's sign-in provider (#233,
 * ADR-0016 "Managing apps becomes a platform permission").
 *
 * Shared by the admin routes. Every change is written to the audit log in
 * the same D1 batch as the change, against `oidc_clients` with the client's
 * row id and the actor's opaque id, never anything about them. Client secrets are returned once,
 * to the person who asked, and never logged or stored in clear.
 */
import type { H3Event } from 'h3'
import { createError } from 'h3'
import { asc } from 'drizzle-orm'
import { groups } from '../../db/schema/identity'
import type { OidcClient } from '../../db/schema/oidc'
import {
  allowedGroups,
  allowedRoles,
  redirectUris,
  type Alongside,
} from '../../identity/provider/clients'
import {
  identityStoreFromEnv,
  IdentityError,
  rawD1,
  type IdentityStore,
} from '../../identity/store'
import { authEnv } from '../auth/config'
import { auditLogDeleteAfter } from '../retention'

export type AppAuditAction =
  | 'register_oidc_client'
  | 'rotate_oidc_client_secret'
  | 'remove_oidc_client'
  | 'change_oidc_client_redirects'
  | 'change_oidc_client_access'
  | 'switch_on_oidc_client'
  | 'switch_off_oidc_client'

/** The identity store, or a 503 when this environment's keys are not set up. */
export async function appsStore(event: H3Event): Promise<{ store: IdentityStore }> {
  const env = authEnv(event)
  const store = await identityStoreFromEnv(env)
  if (!store || !env.DB) {
    console.error(JSON.stringify({ code: 'identity_not_configured' }))
    throw createError({ statusCode: 503, data: { ok: false, error: 'unavailable' } })
  }
  return { store }
}

/**
 * The audit entry for a change to an app, as a statement for the same D1
 * batch as the change itself (`Alongside`), so a refused entry undoes the
 * change rather than leaving it unaudited.
 */
export function auditApp(
  store: IdentityStore,
  action: AppAuditAction,
  actorId: string,
  now: number,
): Alongside {
  return (clientRowId) => [
    rawD1(store)
      .prepare(
        `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
         VALUES (?, ?, ?, ?, 'oidc_clients', ?, ?)`,
      )
      .bind(crypto.randomUUID(), now, actorId, action, clientRowId, auditLogDeleteAfter(now)),
  ]
}

/** An identity error as a 4xx answer with its code; anything else is rethrown. */
export function refusal(error: unknown): never {
  if (error instanceof IdentityError) {
    const status = error.code === 'client_not_found' ? 404 : 422
    throw createError({ statusCode: status, data: { ok: false, error: error.code } })
  }
  throw error
}

/** What the admin page shows of a client. Never the secret's hash. */
export function appSummary(client: OidcClient) {
  return {
    id: client.id,
    clientId: client.clientId,
    name: client.name,
    redirectUris: redirectUris(client),
    confidential: client.clientSecretHash !== null,
    secretPrefix: client.clientSecretPrefix,
    allowedRoles: allowedRoles(client),
    allowedGroups: allowedGroups(client),
    disabled: client.disabled,
    createdAt: client.createdAt,
    updatedAt: client.updatedAt,
  }
}

/** Local groups and teams by name, to choose who may use an app. Not personal data. */
export async function groupChoices(store: IdentityStore) {
  return store.db
    .select({ id: groups.id, name: groups.name, kind: groups.kind })
    .from(groups)
    .orderBy(asc(groups.name))
}
