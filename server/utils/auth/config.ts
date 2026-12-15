import type { D1Database } from '@cloudflare/workers-types'
import type { H3Event } from 'h3'

/**
 * Sign-in settings for this environment (#174, ADR-0011).
 *
 * The provider is Kinmeet mail, an OpenID Connect provider. Its issuer and
 * this environment's client id are public and live in `wrangler.jsonc`; the
 * client secret and AUTH_SECRET are Worker secrets. Anything missing means
 * sign-in is not set up, and every admin request is refused (fail closed).
 */
export interface AuthEnv {
  DB?: D1Database
  OIDC_ISSUER?: string
  OIDC_CLIENT_ID?: string
  OIDC_CLIENT_SECRET?: string
  /** Only addresses at this domain may sign in, for example `kinmeet.org.uk`. */
  OIDC_ADDRESS_DOMAIN?: string
  /** At least 32 characters. Seals the sign-in cookie and refresh tokens. */
  AUTH_SECRET?: string
  SITE_ORIGIN?: string
  KINMEET_ENV?: string
  /** Standard-tier keys (ADR-0015), for platform sessions' `people` rows. */
  DATA_KEY?: string
  DATA_KEY_PREVIOUS?: string
  BLIND_INDEX_KEY?: string
}

export interface AuthConfig {
  issuer: string
  clientId: string
  clientSecret: string
  addressDomain: string
  secret: string
}

const DOMAIN = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

export function authEnv(event: H3Event): AuthEnv {
  return (event.context as { cloudflare?: { env?: AuthEnv } }).cloudflare?.env ?? {}
}

/** Whether an issuer is acceptable here: https, or http on localhost for local runs. */
export function issuerAllowed(issuer: string, environment: string | undefined): boolean {
  let url: URL
  try {
    url = new URL(issuer)
  } catch {
    return false
  }
  if (url.search || url.hash || url.username || url.password) return false
  if (issuer.endsWith('/')) return false
  if (url.protocol === 'https:') return true
  return environment === 'local' && url.protocol === 'http:' && url.hostname === 'localhost'
}

export function authConfig(env: AuthEnv): AuthConfig | null {
  const issuer = env.OIDC_ISSUER ?? ''
  const clientId = env.OIDC_CLIENT_ID ?? ''
  const clientSecret = env.OIDC_CLIENT_SECRET ?? ''
  const addressDomain = (env.OIDC_ADDRESS_DOMAIN ?? '').toLowerCase()
  const secret = env.AUTH_SECRET ?? ''
  if (!issuerAllowed(issuer, env.KINMEET_ENV)) return null
  if (!clientId || clientId.length > 200 || !clientSecret) return null
  if (!DOMAIN.test(addressDomain)) return null
  if (secret.length < 32) return null
  return { issuer, clientId, clientSecret, addressDomain, secret }
}
