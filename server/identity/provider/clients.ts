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
 * - **No per-client roles.** Roles come from `role_assignments`.
 * - **Managing clients is a platform permission** (checked by the route that
 *   calls this), not the fork's "primary admin".
 */
import { eq } from 'drizzle-orm'
import { oidcClients, type OidcClient } from '../../db/schema/oidc'
import { base64url, sha256Hex } from '../../utils/auth/crypto'
import { IdentityError, nowSeconds, type IdentityStore } from '../store'
import { timingSafeEqual } from './jwt'

export const MAX_REDIRECT_URIS = 10
const MAX_REDIRECT_URI_LENGTH = 500
const CLIENT_ID = /^kmc_[A-Za-z0-9_-]{22}$/

function random(bytes: number): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)))
}

/**
 * Whether a URL may be registered as a redirect: an absolute https URL with
 * a host, no user name or password, no fragment and no `*` anywhere, written
 * exactly as the URL parser would write it.
 */
export function isAllowedRedirectUri(value: string): boolean {
  if (value.length > MAX_REDIRECT_URI_LENGTH || value.includes('*')) return false
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || !url.hostname) return false
  if (url.username || url.password || url.hash || value.includes('#')) return false
  return url.href === value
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

export interface NewClient {
  name: string
  redirectUris: readonly string[]
  /** A confidential client (a server) gets a secret; a public one relies on PKCE alone. */
  confidential: boolean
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
): Promise<RegisteredClient> {
  const name = checkName(input.name)
  const uris = checkRedirectUris(input.redirectUris)
  const id = crypto.randomUUID()
  const clientId = `kmc_${random(16)}`
  const secret = input.confidential ? `kmcs_${random(32)}` : null
  await store.db.insert(oidcClients).values({
    id,
    clientId,
    name,
    redirectUris: JSON.stringify(uris),
    clientSecretHash: secret ? await sha256Hex(secret) : null,
    clientSecretPrefix: secret ? secret.slice(0, 10) : null,
    disabled: false,
    createdBy: actorId,
    createdAt: now,
    updatedAt: now,
  })
  return { id, clientId, clientSecret: secret }
}

/** Replaces a client's redirect URLs, with the same checks as registering. */
export async function setRedirectUris(
  store: IdentityStore,
  id: string,
  uris: readonly string[],
  now: number = nowSeconds(),
): Promise<void> {
  const clean = checkRedirectUris(uris)
  const done = await store.db
    .update(oidcClients)
    .set({ redirectUris: JSON.stringify(clean), updatedAt: now })
    .where(eq(oidcClients.id, id))
    .returning({ id: oidcClients.id })
  if (done.length === 0) throw new IdentityError('client_not_found')
}

/** Switches a client off or on. A disabled client gets no codes and no tokens. */
export async function setClientDisabled(
  store: IdentityStore,
  id: string,
  disabled: boolean,
  now: number = nowSeconds(),
): Promise<void> {
  const done = await store.db
    .update(oidcClients)
    .set({ disabled, updatedAt: now })
    .where(eq(oidcClients.id, id))
    .returning({ id: oidcClients.id })
  if (done.length === 0) throw new IdentityError('client_not_found')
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
