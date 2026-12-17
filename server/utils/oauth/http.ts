/**
 * HTTP helpers for the provider's endpoints (#233, ADR-0016 "The provider").
 *
 * Ported from the Kinmeet mail fork (`server/lib/oidc/http.ts`, AGPL-3.0),
 * onto h3. What is the same: JSON answers that are never cached, errors as
 * `{ error, error_description }`, form bodies only on the token and
 * revocation endpoints, and client authentication by `client_secret_basic`,
 * `client_secret_post` or none for a public client.
 *
 * What changes: the issuer is this environment's own site origin, checked
 * against `SITE_ORIGIN`, never a forwarded header; and the store comes from
 * the Worker's keys, so a missing key answers 503 rather than signing with
 * nothing.
 */
import type { H3Event } from 'h3'
import { getRequestHeader, readRawBody, setResponseHeaders, setResponseStatus } from 'h3'
import type { OidcClient } from '../../db/schema/oidc'
import { findClient, verifyClientSecret } from '../../identity/provider/clients'
import { identityStoreFromEnv, type IdentityStore } from '../../identity/store'
import { authEnv } from '../auth/config'
import { siteOriginOf } from '../auth/flow'

/** The platform's own page for a sign-in to an app that can't go ahead. */
export const BLOCKED_PAGE = '/oauth/blocked'
export const AUTHORIZE_PATH = '/oauth/authorize'

/** Form bodies on the token and revocation endpoints are small. */
export const OAUTH_FORM_CAP = 4 * 1024

/**
 * Token, revocation and UserInfo answers may be read by a browser app on
 * another origin. No cookie is ever read on these endpoints, and `*` never
 * lets a browser send one, so this opens nothing a server could not do.
 */
export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '600',
} as const

/** Set on every token-bearing answer (RFC 6749 section 5.1). */
const NO_STORE = { 'Cache-Control': 'no-store', Pragma: 'no-cache' } as const

export interface ProviderContext {
  store: IdentityStore
  /** This environment's own origin, which is the issuer. */
  issuer: string
}

/** The store and issuer, or `null` when this environment is not set up for them. */
export async function providerContext(event: H3Event): Promise<ProviderContext | null> {
  const env = authEnv(event)
  const issuer = siteOriginOf(event, env)
  const store = await identityStoreFromEnv(env)
  if (!issuer || !store) return null
  return { store, issuer }
}

/** A JSON answer that is never cached, with the CORS headers. */
export function oauthJson(event: H3Event, body: unknown, status = 200) {
  setResponseStatus(event, status)
  setResponseHeaders(event, { ...NO_STORE, ...CORS_HEADERS })
  return body
}

export function oauthError(event: H3Event, error: string, description: string, status = 400) {
  return oauthJson(event, { error, error_description: description }, status)
}

/** Sent when the provider's keys or site origin are missing here. */
export function providerUnavailable(event: H3Event) {
  console.error(JSON.stringify({ code: 'provider_not_configured' }))
  return oauthError(event, 'temporarily_unavailable', 'Sign-in is not available here', 503)
}

/** The answer to a CORS preflight. */
export function preflight(event: H3Event, methods: string) {
  setResponseStatus(event, 204)
  setResponseHeaders(event, { ...CORS_HEADERS, 'Access-Control-Allow-Methods': methods })
  return ''
}

/**
 * An `application/x-www-form-urlencoded` body, as RFC 6749 requires on the
 * token endpoint, or `null` for any other type or an oversized body.
 */
export async function readForm(event: H3Event): Promise<URLSearchParams | null> {
  const type = (getRequestHeader(event, 'Content-Type') ?? '').toLowerCase()
  if (!type.startsWith('application/x-www-form-urlencoded')) return null
  const text = (await readRawBody(event, 'utf8')) ?? ''
  if (text.length > OAUTH_FORM_CAP) return null
  return new URLSearchParams(text)
}

/**
 * The credentials after an `Authorization` scheme, or `null` for another
 * scheme. The scheme is matched without regard to case (RFC 7235 section 2.1).
 */
export function authScheme(header: string | undefined, scheme: 'basic' | 'bearer'): string | null {
  const match = /^([A-Za-z]+) +(\S.*)$/.exec(header?.trim() ?? '')
  if (!match || match[1]!.toLowerCase() !== scheme) return null
  return match[2]!.trim()
}

function decodeBasic(header: string | undefined): { clientId: string; secret: string } | null {
  const credentials = authScheme(header, 'basic')
  if (credentials === null) return null
  try {
    const decoded = atob(credentials)
    const colon = decoded.indexOf(':')
    if (colon < 0) return null
    // RFC 6749 section 2.3.1: both parts are form-encoded before Basic encoding.
    const part = (value: string) => decodeURIComponent(value.replace(/\+/g, ' '))
    return { clientId: part(decoded.slice(0, colon)), secret: part(decoded.slice(colon + 1)) }
  } catch {
    return null
  }
}

/**
 * Authenticates the client on the token and revocation endpoints. Returns
 * the client, or the error answer to send. A disabled client fails like an
 * unknown one.
 */
export async function authenticateClient(
  event: H3Event,
  store: IdentityStore,
  form: URLSearchParams,
): Promise<{ ok: true; client: OidcClient } | { ok: false; answer: unknown }> {
  const basic = decodeBasic(getRequestHeader(event, 'Authorization'))
  const formId = form.get('client_id')
  if (basic && formId && formId !== basic.clientId) {
    return {
      ok: false,
      answer: oauthError(
        event,
        'invalid_request',
        'client_id does not match the Authorization header',
      ),
    }
  }
  if (basic && form.get('client_secret')) {
    return {
      ok: false,
      answer: oauthError(event, 'invalid_request', 'Use one way to authenticate the client'),
    }
  }
  const client = await findClient(store, basic?.clientId ?? formId)
  const secret = basic?.secret ?? form.get('client_secret')
  if (!client || client.disabled || !(await verifyClientSecret(client, secret))) {
    if (basic) setResponseHeaders(event, { 'WWW-Authenticate': 'Basic realm="oauth"' })
    return {
      ok: false,
      answer: oauthError(event, 'invalid_client', 'Client authentication failed', 401),
    }
  }
  return { ok: true, client }
}
