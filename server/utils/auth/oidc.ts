/**
 * The OpenID Connect client for Kinmeet mail (#174, ADR-0011).
 *
 * Authorisation code flow with PKCE (S256), state and nonce. Tokens come
 * straight from the provider's token endpoint over TLS; the ID token's
 * signature (ES256, keys from the provider's JWKS) is still checked, along
 * with its issuer, audience, authorised party, expiry and nonce.
 */
import type { AuthConfig } from './config'
import { fromBase64url } from './crypto'

const CLOCK_SKEW_SECONDS = 60
const DISCOVERY_TTL_MS = 10 * 60 * 1000
const KEYS_TTL_MS = 10 * 60 * 1000
// An unknown kid makes us look again at most once a minute.
const KEYS_REFRESH_MIN_MS = 60 * 1000
const TIMEOUT_MS = 5000

export interface Endpoints {
  authorization: string
  token: string
  jwks: string
  revocation: string | null
}

export interface IdClaims {
  sub: string
  email: string
  name: string
  roles: unknown
  amr: string[]
  authTime: number
}

export interface TokenSet {
  idToken: string
  refreshToken: string
}

/** A refusal from the provider (the person may not sign in) rather than a fault. */
export class ProviderRefused extends Error {
  constructor(public reason: string) {
    super(reason)
  }
}

interface Jwk extends JsonWebKey {
  kid?: string
}

const discoveryCache = new Map<string, { endpoints: Endpoints; at: number }>()
const keyCache = new Map<string, { keys: Jwk[]; at: number }>()

/** Clears cached discovery documents and keys (tests only). */
export function clearOidcCaches() {
  discoveryCache.clear()
  keyCache.clear()
}

function sameOrigin(url: unknown, issuer: string): url is string {
  if (typeof url !== 'string') return false
  try {
    return new URL(url).origin === new URL(issuer).origin
  } catch {
    return false
  }
}

/** The provider's endpoints, from its discovery document, all on the issuer's own origin. */
export async function discover(config: AuthConfig): Promise<Endpoints> {
  const cached = discoveryCache.get(config.issuer)
  if (cached && Date.now() - cached.at < DISCOVERY_TTL_MS) return cached.endpoints
  const response = await fetch(`${config.issuer}/.well-known/openid-configuration`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!response.ok) throw new Error('oidc_discovery_failed')
  const doc = (await response.json()) as Record<string, unknown>
  if (doc.issuer !== config.issuer) throw new Error('oidc_discovery_issuer_mismatch')
  const methods = doc.code_challenge_methods_supported
  if (Array.isArray(methods) && !methods.includes('S256')) throw new Error('oidc_no_pkce')
  const { authorization_endpoint, token_endpoint, jwks_uri, revocation_endpoint } = doc
  if (
    !sameOrigin(authorization_endpoint, config.issuer) ||
    !sameOrigin(token_endpoint, config.issuer) ||
    !sameOrigin(jwks_uri, config.issuer)
  ) {
    throw new Error('oidc_discovery_endpoints')
  }
  const endpoints: Endpoints = {
    authorization: authorization_endpoint,
    token: token_endpoint,
    jwks: jwks_uri,
    revocation: sameOrigin(revocation_endpoint, config.issuer) ? revocation_endpoint : null,
  }
  discoveryCache.set(config.issuer, { endpoints, at: Date.now() })
  return endpoints
}

export interface AuthoriseInput {
  state: string
  nonce: string
  challenge: string
  redirectUri: string
  /** Ask for a fresh sign-in now, for the passkey re-check. */
  fresh: boolean
}

export async function authoriseUrl(config: AuthConfig, input: AuthoriseInput): Promise<string> {
  const { authorization } = await discover(config)
  const query = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: input.redirectUri,
    response_type: 'code',
    scope: 'openid profile email',
    state: input.state,
    nonce: input.nonce,
    code_challenge: input.challenge,
    code_challenge_method: 'S256',
  })
  // Only `prompt=login`, never `max_age=0` as well: Kinmeet mail drops `prompt` when it sends
  // the browser back to its authorise page after signing in, but keeps `max_age`, and a sign-in
  // is always older than zero seconds by then, so it asks again for ever. The callback checks
  // `auth_time` itself (within two minutes), which is what `max_age` was for.
  if (input.fresh) query.set('prompt', 'login')
  return `${authorization}?${query}`
}

async function tokenRequest(config: AuthConfig, body: Record<string, string>): Promise<TokenSet> {
  const { token } = await discover(config)
  const response = await fetch(token, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      authorization: `Basic ${btoa(`${encodeURIComponent(config.clientId)}:${encodeURIComponent(config.clientSecret)}`)}`,
    },
    body: new URLSearchParams(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const result = (await response.json().catch(() => ({}))) as Record<string, unknown>
  if (!response.ok) {
    // invalid_grant and access_denied mean the provider says no: signed out,
    // account disabled, role removed, refresh token reused.
    const error = typeof result.error === 'string' ? result.error : ''
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      throw new ProviderRefused(error || 'refused')
    }
    throw new Error('oidc_token_failed')
  }
  if (typeof result.id_token !== 'string' || typeof result.refresh_token !== 'string') {
    throw new Error('oidc_token_incomplete')
  }
  return { idToken: result.id_token, refreshToken: result.refresh_token }
}

export function exchangeCode(
  config: AuthConfig,
  input: { code: string; verifier: string; redirectUri: string },
): Promise<TokenSet> {
  return tokenRequest(config, {
    grant_type: 'authorization_code',
    code: input.code,
    code_verifier: input.verifier,
    redirect_uri: input.redirectUri,
  })
}

export function refreshTokens(config: AuthConfig, refreshToken: string): Promise<TokenSet> {
  return tokenRequest(config, { grant_type: 'refresh_token', refresh_token: refreshToken })
}

/** Ends the refresh token at the provider. Best effort: a failure is logged, not shown. */
export async function revokeToken(config: AuthConfig, refreshToken: string): Promise<void> {
  try {
    const { revocation } = await discover(config)
    if (!revocation) return
    await fetch(revocation, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        authorization: `Basic ${btoa(`${encodeURIComponent(config.clientId)}:${encodeURIComponent(config.clientSecret)}`)}`,
      },
      body: new URLSearchParams({ token: refreshToken, token_type_hint: 'refresh_token' }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    console.error(JSON.stringify({ code: 'oidc_revoke_failed' }))
  }
}

async function providerKeys(config: AuthConfig, refresh: boolean): Promise<Jwk[]> {
  const cached = keyCache.get(config.issuer)
  const age = cached ? Date.now() - cached.at : Infinity
  if (cached && age < (refresh ? KEYS_REFRESH_MIN_MS : KEYS_TTL_MS)) return cached.keys
  const { jwks } = await discover(config)
  const response = await fetch(jwks, { signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!response.ok) throw new Error('oidc_keys_unavailable')
  const body = (await response.json()) as { keys?: unknown }
  const keys = Array.isArray(body.keys) ? (body.keys as Jwk[]) : []
  keyCache.set(config.issuer, { keys, at: Date.now() })
  return keys
}

function decodeJson(part: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(fromBase64url(part)))
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

const refuse = (reason: string): never => {
  throw new ProviderRefused(reason)
}

/**
 * Checks an ID token and returns what the platform uses from it. Throws
 * ProviderRefused for a token that does not pass.
 */
export async function verifyIdToken(
  config: AuthConfig,
  idToken: string,
  { nonce, now = Math.floor(Date.now() / 1000) }: { nonce: string | null; now?: number },
): Promise<IdClaims> {
  const parts = idToken.split('.')
  if (parts.length !== 3) refuse('id_token_malformed')
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string]
  const header = decodeJson(headerPart)
  const claims = decodeJson(payloadPart)
  if (!header || !claims || header.alg !== 'ES256' || typeof header.kid !== 'string') {
    refuse('id_token_malformed')
  }

  let keys = await providerKeys(config, false)
  let jwk = keys.find((key) => key.kid === header!.kid)
  if (!jwk) {
    keys = await providerKeys(config, true)
    jwk = keys.find((key) => key.kid === header!.kid)
  }
  if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256') refuse('id_token_key_unknown')

  let valid: boolean
  try {
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'EC', crv: 'P-256', x: jwk!.x, y: jwk!.y, ext: true },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    )
    valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      fromBase64url(signaturePart),
      new TextEncoder().encode(`${headerPart}.${payloadPart}`),
    )
  } catch {
    valid = false
  }
  if (!valid) refuse('id_token_signature')

  const c = claims!
  const audiences = Array.isArray(c.aud) ? c.aud : [c.aud]
  if (c.iss !== config.issuer) refuse('id_token_issuer')
  if (!audiences.includes(config.clientId)) refuse('id_token_audience')
  if (audiences.length > 1 && c.azp !== config.clientId) refuse('id_token_azp')
  if (c.azp !== undefined && c.azp !== config.clientId) refuse('id_token_azp')
  if (typeof c.exp !== 'number' || c.exp + CLOCK_SKEW_SECONDS < now) refuse('id_token_expired')
  if (typeof c.iat !== 'number' || c.iat - CLOCK_SKEW_SECONDS > now) refuse('id_token_iat')
  if (nonce !== null && c.nonce !== nonce) refuse('id_token_nonce')
  if (typeof c.sub !== 'string' || c.sub.length < 1 || c.sub.length > 100) refuse('id_token_sub')
  if (typeof c.email !== 'string' || c.email_verified !== true) refuse('id_token_email')
  if (typeof c.auth_time !== 'number') refuse('id_token_auth_time')
  const amr = Array.isArray(c.amr) ? c.amr.filter((v): v is string => typeof v === 'string') : []
  return {
    sub: c.sub as string,
    email: (c.email as string).toLowerCase(),
    name: typeof c.name === 'string' ? c.name.slice(0, 100) : '',
    roles: c.roles,
    amr,
    authTime: c.auth_time as number,
  }
}

/** Two steps: a passkey (which verifies the person) or a password and a second factor. */
export function isTwoStep(amr: readonly string[]): boolean {
  return amr.includes('hwk') || amr.includes('mfa')
}

/** A passkey sign-in, the only way to pass the re-check before sensitive actions. */
export function isPasskey(amr: readonly string[]): boolean {
  return amr.includes('hwk')
}
