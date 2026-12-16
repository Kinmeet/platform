/**
 * Services registered with the provider (ADR-0016 "The provider").
 *
 * Ported from the Kinmeet mail fork (`server/lib/oidc/apps.ts`, AGPL-3.0),
 * with these changes:
 *
 * - **Exact redirect matching only** (RFC 9700 section 2.1). The fork's
 *   wildcard URLs, and its `tldts` dependency, are not ported. A registered
 *   URL must already be in the form `new URL()` writes it, so the string a
 *   client registers is the only string that matches: no case folding, no
 *   default ports, no trailing-slash or encoding variants.
 * - **https only.** The fork allowed plain http for localhost; nothing here
 *   needs it, because tests call the library directly.
 * - **No per-client roles table.** Roles come from `role_assignments`. A
 *   client may instead name the roles and groups whose people may use it
 *   (migration 0021, `mayUseClient`); with neither, anyone who can sign in
 *   may.
 * - **Managing clients is a platform permission** (checked by the route that
 *   calls this), not the fork's "primary admin".
 */
import { asc, eq, inArray } from 'drizzle-orm'
import type { D1PreparedStatement } from '@cloudflare/workers-types'
import { isAllowedRedirectUri, MAX_REDIRECT_URIS } from '../../../shared/identity/redirect-uris'
import type { P4Role } from '../../../shared/privacy/roles'
import { groups } from '../../db/schema/identity'
import {
  oidcAuthorizationCodes,
  oidcClients,
  oidcRefreshTokens,
  type OidcClient,
} from '../../db/schema/oidc'
import { base64url, sha256Hex } from '../../utils/auth/crypto'
import { effectiveGroupIds } from '../groups'
import { activeGrants, isP4Role } from '../roles'
import { IdentityError, nowSeconds, rawD1, type IdentityStore } from '../store'
import { timingSafeEqual } from './jwt'

export { isAllowedRedirectUri, MAX_REDIRECT_URIS }

export const MAX_ALLOWED_GROUPS = 50
const CLIENT_ID = /^kmc_[A-Za-z0-9_-]{22}$/

function random(bytes: number): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)))
}

/** Whether `requested` is one of the client's registered URLs, character for character. */
export function isRegisteredRedirectUri(
  client: Pick<OidcClient, 'redirectUris'>,
  requested: string,
): boolean {
  return redirectUris(client).some((registered) => registered === requested)
}

export function redirectUris(client: Pick<OidcClient, 'redirectUris'>): string[] {
  try {
    const parsed: unknown = JSON.parse(client.redirectUris)
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : []
  } catch {
    return []
  }
}

function checkRedirectUris(uris: readonly string[]): string[] {
  if (uris.length < 1 || uris.length > MAX_REDIRECT_URIS) {
    throw new IdentityError('redirect_uri_invalid')
  }
  if (!uris.every(isAllowedRedirectUri)) throw new IdentityError('redirect_uri_invalid')
  return [...new Set(uris)]
}

function checkName(value: string): string {
  const name = value.trim()
  if (name.length < 1 || name.length > 80 || /\p{Cc}/u.test(name)) {
    throw new IdentityError('client_name_invalid')
  }
  return name
}

function jsonList(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : []
  } catch {
    return []
  }
}

/** The roles a client is limited to; empty with no group either means anyone. */
export function allowedRoles(client: Pick<OidcClient, 'allowedRoles'>): P4Role[] {
  return jsonList(client.allowedRoles).filter(isP4Role)
}

/** The groups a client is limited to, by `groups.id`. */
export function allowedGroups(client: Pick<OidcClient, 'allowedGroups'>): string[] {
  return jsonList(client.allowedGroups)
}

function checkAllowedRoles(roles: readonly string[] | undefined): P4Role[] {
  const list = [...new Set(roles ?? [])]
  if (!list.every(isP4Role)) throw new IdentityError('role_unknown')
  return list as P4Role[]
}

async function checkAllowedGroups(
  store: IdentityStore,
  ids: readonly string[] | undefined,
): Promise<string[]> {
  const list = [...new Set(ids ?? [])]
  if (list.length > MAX_ALLOWED_GROUPS) throw new IdentityError('group_not_found')
  if (list.length === 0) return list
  const found = await store.db
    .select({ id: groups.id })
    .from(groups)
    .where(inArray(groups.id, list))
  if (found.length !== list.length) throw new IdentityError('group_not_found')
  return list
}

/**
 * Whether this person may sign in to this client: always, when it names no
 * roles and no groups; otherwise only if they hold one of its roles (in any
 * group) or are in one of its groups, or a group nested inside one. Read
 * now, so a role that ends or a removal takes effect at the next refresh.
 */
export async function mayUseClient(
  store: IdentityStore,
  client: Pick<OidcClient, 'allowedRoles' | 'allowedGroups'>,
  personId: string,
  now: number = nowSeconds(),
): Promise<boolean> {
  const roles = new Set<string>(allowedRoles(client))
  const groupIds = new Set(allowedGroups(client))
  if (roles.size === 0 && groupIds.size === 0) return true
  if (roles.size > 0) {
    const grants = await activeGrants(store, personId, now)
    if (grants.some((grant) => roles.has(grant.role))) return true
  }
  if (groupIds.size > 0) {
    const theirs = await effectiveGroupIds(store, personId)
    if (theirs.some((id) => groupIds.has(id))) return true
  }
  return false
}

/**
 * Statements to run in the same D1 batch as a change to a client, such as
 * its audit entry, so both are written or neither is (D1 runs a batch as one
 * transaction). Given the client's row id.
 */
export type Alongside = (rowId: string) => D1PreparedStatement[]

const nothingAlongside: Alongside = () => []

/**
 * Runs a change and the statements alongside it as one D1 batch. The change
 * is built by Drizzle and handed to D1 as its SQL and bound parameters, the
 * same statement Drizzle would run.
 */
type Statement = { toSQL(): { sql: string; params: unknown[] } }

async function inOneBatch(
  store: IdentityStore,
  change: Statement | Statement[],
  rowId: string,
  alongside: Alongside,
): Promise<void> {
  const d1 = rawD1(store)
  const statements = (Array.isArray(change) ? change : [change]).map((one) => {
    const { sql, params } = one.toSQL()
    return d1.prepare(sql).bind(...params)
  })
  await d1.batch([...statements, ...alongside(rowId)])
}

export interface NewClient {
  name: string
  redirectUris: readonly string[]
  /** A confidential client (a server) gets a secret; a public one relies on PKCE alone. */
  confidential: boolean
  /** P4 roles whose holders may use it. Leave both lists empty for anyone who can sign in. */
  allowedRoles?: readonly string[]
  /** Groups (by id) whose members may use it. */
  allowedGroups?: readonly string[]
  /** Register it switched off, so nobody can sign in to it until someone switches it on. */
  disabled?: boolean
}

export interface RegisteredClient {
  id: string
  clientId: string
  /** Shown once, to the person registering it. Only its hash is kept. */
  clientSecret: string | null
}

/** Registers a client. The caller has checked the actor may manage clients. */
export async function registerClient(
  store: IdentityStore,
  input: NewClient,
  actorId: string,
  now: number = nowSeconds(),
  alongside: Alongside = nothingAlongside,
): Promise<RegisteredClient> {
  const name = checkName(input.name)
  const uris = checkRedirectUris(input.redirectUris)
  const roles = checkAllowedRoles(input.allowedRoles)
  const groupIds = await checkAllowedGroups(store, input.allowedGroups)
  const id = crypto.randomUUID()
  const clientId = `kmc_${random(16)}`
  const secret = input.confidential ? `kmcs_${random(32)}` : null
  const insert = store.db.insert(oidcClients).values({
    id,
    clientId,
    name,
    redirectUris: JSON.stringify(uris),
    clientSecretHash: secret ? await sha256Hex(secret) : null,
    clientSecretPrefix: secret ? secret.slice(0, 10) : null,
    disabled: input.disabled ?? false,
    allowedRoles: JSON.stringify(roles),
    allowedGroups: JSON.stringify(groupIds),
    createdBy: actorId,
    createdAt: now,
    updatedAt: now,
  })
  await inOneBatch(store, insert, id, alongside)
  return { id, clientId, clientSecret: secret }
}

/**
 * Replaces a confidential client's secret. The old one stops working at
 * once; the new one is returned to be shown once. A public client has no
 * secret to replace.
 */
export async function rotateClientSecret(
  store: IdentityStore,
  id: string,
  now: number = nowSeconds(),
  alongside: Alongside = nothingAlongside,
): Promise<string> {
  const [row] = await store.db
    .select({ hash: oidcClients.clientSecretHash })
    .from(oidcClients)
    .where(eq(oidcClients.id, id))
    .limit(1)
  if (!row) throw new IdentityError('client_not_found')
  if (!row.hash) throw new IdentityError('client_is_public')
  const secret = `kmcs_${random(32)}`
  const update = store.db
    .update(oidcClients)
    .set({
      clientSecretHash: await sha256Hex(secret),
      clientSecretPrefix: secret.slice(0, 10),
      updatedAt: now,
    })
    .where(eq(oidcClients.id, id))
  await inOneBatch(store, update, id, alongside)
  return secret
}

/**
 * Removes a client. Its codes and refresh tokens go with it (ON DELETE
 * CASCADE), so everyone signed in to it is signed out at their next refresh.
 */
export async function removeClient(
  store: IdentityStore,
  id: string,
  alongside: Alongside = nothingAlongside,
): Promise<void> {
  const [row] = await store.db
    .select({ id: oidcClients.id })
    .from(oidcClients)
    .where(eq(oidcClients.id, id))
    .limit(1)
  if (!row) throw new IdentityError('client_not_found')
  await inOneBatch(store, store.db.delete(oidcClients).where(eq(oidcClients.id, id)), id, alongside)
}

/** Every registered client, by name. No secrets: only their first characters. */
export async function listClients(store: IdentityStore): Promise<OidcClient[]> {
  return store.db.select().from(oidcClients).orderBy(asc(oidcClients.name), asc(oidcClients.id))
}

/** Throws `client_not_found` unless a client has this row id. */
async function mustExist(store: IdentityStore, id: string): Promise<void> {
  const [row] = await store.db
    .select({ id: oidcClients.id })
    .from(oidcClients)
    .where(eq(oidcClients.id, id))
    .limit(1)
  if (!row) throw new IdentityError('client_not_found')
}

/** Replaces a client's redirect URLs, with the same checks as registering. */
export async function setRedirectUris(
  store: IdentityStore,
  id: string,
  uris: readonly string[],
  now: number = nowSeconds(),
  alongside: Alongside = nothingAlongside,
): Promise<void> {
  const clean = checkRedirectUris(uris)
  await mustExist(store, id)
  const update = store.db
    .update(oidcClients)
    .set({ redirectUris: JSON.stringify(clean), updatedAt: now })
    .where(eq(oidcClients.id, id))
  await inOneBatch(store, update, id, alongside)
}

/**
 * Replaces who may use a client, with the same checks as registering. Both
 * lists empty means anyone who can sign in. Someone it no longer allows is
 * refused at their next refresh or UserInfo call (`mayUseClient`).
 */
export async function setClientAccess(
  store: IdentityStore,
  id: string,
  access: { allowedRoles?: readonly string[]; allowedGroups?: readonly string[] },
  now: number = nowSeconds(),
  alongside: Alongside = nothingAlongside,
): Promise<void> {
  const roles = checkAllowedRoles(access.allowedRoles)
  const groupIds = await checkAllowedGroups(store, access.allowedGroups)
  await mustExist(store, id)
  const update = store.db
    .update(oidcClients)
    .set({
      allowedRoles: JSON.stringify(roles),
      allowedGroups: JSON.stringify(groupIds),
      updatedAt: now,
    })
    .where(eq(oidcClients.id, id))
  await inOneBatch(store, update, id, alongside)
}

/** Switches a client off or on. A disabled client gets no codes and no tokens. */
export async function setClientDisabled(
  store: IdentityStore,
  id: string,
  disabled: boolean,
  now: number = nowSeconds(),
  alongside: Alongside = nothingAlongside,
): Promise<void> {
  await mustExist(store, id)
  const update = store.db
    .update(oidcClients)
    .set({ disabled, updatedAt: now })
    .where(eq(oidcClients.id, id))
  // Switching off ends every sign-in to the app there and then: its unused codes and its refresh
  // tokens go in the same batch, so switching it on again never brings an old session back.
  const ends = disabled
    ? [
        store.db.delete(oidcAuthorizationCodes).where(eq(oidcAuthorizationCodes.clientId, id)),
        store.db.delete(oidcRefreshTokens).where(eq(oidcRefreshTokens.clientId, id)),
      ]
    : []
  await inOneBatch(store, [update, ...ends], id, alongside)
}

/** The client with this public id, or `null`. Disabled clients are returned; callers check. */
export async function findClient(
  store: IdentityStore,
  clientId: string | null | undefined,
): Promise<OidcClient | null> {
  if (!clientId || !CLIENT_ID.test(clientId)) return null
  const rows = await store.db
    .select()
    .from(oidcClients)
    .where(eq(oidcClients.clientId, clientId))
    .limit(1)
  return rows[0] ?? null
}

/**
 * Checks a client's secret. A public client has none and passes with none;
 * a confidential client must send the right one.
 */
export async function verifyClientSecret(
  client: Pick<OidcClient, 'clientSecretHash'>,
  secret: string | null | undefined,
): Promise<boolean> {
  if (!client.clientSecretHash) return !secret
  if (!secret || secret.length > 200) return false
  return timingSafeEqual(await sha256Hex(secret), client.clientSecretHash)
}
