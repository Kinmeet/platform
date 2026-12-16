/**
 * The sign-in round trip to Kinmeet mail (#174). Its state, nonce and PKCE
 * verifier travel in a short-lived cookie sealed with AUTH_SECRET, so the
 * platform stores nothing until the provider has answered.
 */
import type { H3Event } from 'h3'
import { deleteCookie, getCookie, setCookie, toWebRequest } from 'h3'
import type { AuthConfig, AuthEnv } from './config'
import { seal, unseal } from './crypto'
import { originAllowed } from '../forms/site-origin'

export const FLOW_COOKIE = '__Host-kinmeet_sign_in'
const FLOW_SECONDS = 10 * 60

export interface Flow {
  state: string
  nonce: string
  verifier: string
  next: string
  confirm: boolean
  redirectUri: string
  startedAt: number
}

/** The longest `next` kept: room for a sign-in request from a registered app. */
export const MAX_NEXT_LENGTH = 2048

/**
 * A sign-in request from a registered app (#233), to come back to after
 * signing in. Only the provider's own authorisation endpoint, with a query
 * as `URLSearchParams` writes one, so nothing here can point elsewhere; the
 * endpoint checks every parameter again.
 */
const AUTHORIZE_NEXT = /^\/oauth\/authorize\?[A-Za-z0-9\-._~*%&=+]+$/

/**
 * Only admin pages, and the provider's authorisation endpoint, are
 * somewhere to come back to; anything else goes to /admin.
 */
export function safeNext(value: unknown): string {
  if (typeof value !== 'string' || value.length > MAX_NEXT_LENGTH) return '/admin'
  if (AUTHORIZE_NEXT.test(value)) return value
  if (value.length > 512) return '/admin'
  if (!/^\/admin(\/[A-Za-z0-9\-._~/]*)?$/.test(value) || value.includes('//')) return '/admin'
  return value
}

/** This request's own origin, if it is this environment's site; otherwise null. */
export function siteOriginOf(event: H3Event, env: AuthEnv): string | null {
  // The URL the Worker was asked for, not one built from forwarded headers.
  const origin = new URL(toWebRequest(event).url).origin
  if (!env.SITE_ORIGIN) return null
  return originAllowed(origin, { siteOrigin: env.SITE_ORIGIN, environment: env.KINMEET_ENV })
    ? origin
    : null
}

export async function saveFlow(event: H3Event, config: AuthConfig, flow: Flow) {
  setCookie(event, FLOW_COOKIE, await seal(config.secret, 'sign-in-flow', flow), {
    httpOnly: true,
    secure: true,
    // Lax, so it comes back with the provider's top-level redirect.
    sameSite: 'lax',
    path: '/',
    maxAge: FLOW_SECONDS,
  })
}

/** The flow this browser started, read once and cleared; null if missing, altered or too old. */
export async function takeFlow(
  event: H3Event,
  config: AuthConfig,
  now: number,
): Promise<Flow | null> {
  const sealed = getCookie(event, FLOW_COOKIE)
  deleteCookie(event, FLOW_COOKIE, { httpOnly: true, secure: true, sameSite: 'lax', path: '/' })
  const flow = await unseal<Flow>(config.secret, 'sign-in-flow', sealed)
  if (!flow || now - flow.startedAt > FLOW_SECONDS) return null
  return flow
}
