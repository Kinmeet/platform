/**
 * What every passkey route under `/api/auth/passkey/` shares (#232,
 * ADR-0016 "Signing in").
 *
 * - **Same origin only:** a JSON POST whose `Origin` is this environment's
 *   site, as for forms.
 * - **Fail closed:** no passkey settings for this address (`passkeyConfig`),
 *   no database or no standard-tier keys all answer 503.
 * - **Strict bodies:** each route's body is read up to a cap and checked
 *   with zod; anything else is a 400.
 * - **One ceremony per browser,** bound by the `__Host-kinmeet_passkey`
 *   cookie (HttpOnly, Secure, SameSite=Strict, 10 minutes). Only its hash is
 *   stored (`webauthn_ceremonies`).
 * - **Errors log a code only,** never a body, header, address or name.
 */
import type { D1Database } from '@cloudflare/workers-types'
import type {
  AuthenticationResponseJSON,
  AuthenticatorTransport,
  RegistrationResponseJSON,
} from '@simplewebauthn/server'
import type { H3Event } from 'h3'
import {
  defineEventHandler,
  deleteCookie,
  getCookie,
  getRequestHeader,
  setCookie,
  setResponseHeader,
  setResponseStatus,
  toWebRequest,
} from 'h3'
import { z } from 'zod'
import { CEREMONY_COOKIE, CEREMONY_SECONDS } from '../../identity/passkeys/ceremonies'
import { passkeyConfig, type PasskeyConfig } from '../../identity/passkeys/config'
import { IdentityError, identityStoreFromEnv, type IdentityStore } from '../../identity/store'
import { isSameOriginJsonPost, parseJsonObject, readCappedBody } from '../forms/request'
import { withinRateLimit, type RateLimiter } from '../forms/rate-limit'
import { originAllowed } from '../forms/site-origin'
import { lookUpActor } from '../admin/guard'
import { authConfig, authEnv, type AuthEnv } from './config'
import { MAX_NEXT_LENGTH } from './flow'

/** The page that re-checks a platform passkey (`CONFIRM_PATH` sends platform sessions here). */
export const PASSKEY_CONFIRM_PAGE = '/passkey/confirm'

/** Largest bodies: a sign-in or re-check, and an enrolment (which carries the public key). */
export const ASSERTION_BODY_CAP = 8 * 1024
export const REGISTRATION_BODY_CAP = 16 * 1024
export const SMALL_BODY_CAP = 1024

export interface PasskeyEnv extends AuthEnv {
  RATE_LIMIT_HMAC_KEY?: string
  FORM_RATE_LIMITER?: RateLimiter
  FORM_GLOBAL_RATE_LIMITER?: RateLimiter
}

export interface PasskeyContext {
  event: H3Event
  env: PasskeyEnv
  db: D1Database
  store: IdentityStore
  config: PasskeyConfig
  now: number
}

/** A refusal with a status and a code the page knows how to explain. */
export class PasskeyRefusal extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(code)
    this.name = 'PasskeyRefusal'
  }
}

/** How an identity error is answered. Codes only; the page words them. */
function refusalFor(error: IdentityError): PasskeyRefusal {
  switch (error.code) {
    case 'ceremony_invalid':
      return new PasskeyRefusal(400, 'expired')
    case 'passkey_invalid':
    case 'passkey_not_found':
    case 'passkey_counter_stale':
      return new PasskeyRefusal(400, 'passkey_refused')
    case 'enrolment_link_invalid':
      return new PasskeyRefusal(410, 'link_expired')
    case 'cannot_sign_in':
    case 'person_not_found':
    case 'enrolment_not_for_own_email':
      return new PasskeyRefusal(403, 'cannot_sign_in')
    default:
      return new PasskeyRefusal(400, 'refused')
  }
}

const base64url = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .regex(/^[A-Za-z0-9_-]+$/)

const transportNames = ['ble', 'cable', 'hybrid', 'internal', 'nfc', 'smart-card', 'usb'] as const

/** Extension results we may read; anything else is dropped. PRF output is never kept (D-56). */
const extensionResults = z
  .object({
    credProps: z.object({ rk: z.boolean().optional() }).optional(),
    prf: z.object({ enabled: z.boolean().optional() }).optional(),
  })
  .optional()
  .transform((value) => {
    const out: { credProps?: { rk?: boolean }; prf?: { enabled?: boolean } } = {}
    if (value?.credProps) out.credProps = value.credProps
    if (value?.prf && value.prf.enabled !== undefined) out.prf = { enabled: value.prf.enabled }
    return out
  })

const attachment = z.enum(['platform', 'cross-platform']).optional()

/** What `startAuthentication()` in `@simplewebauthn/browser` sends back. */
export const authenticationResponse = z
  .object({
    id: base64url(1366),
    rawId: base64url(1366),
    type: z.literal('public-key'),
    response: z.object({
      clientDataJSON: base64url(4096),
      authenticatorData: base64url(4096),
      signature: base64url(1024),
      userHandle: base64url(512).optional(),
    }),
    clientExtensionResults: extensionResults,
    authenticatorAttachment: attachment,
  })
  .transform((value) => value as AuthenticationResponseJSON)

/** What `startRegistration()` in `@simplewebauthn/browser` sends back. */
export const registrationResponse = z
  .object({
    id: base64url(1366),
    rawId: base64url(1366),
    type: z.literal('public-key'),
    response: z.object({
      clientDataJSON: base64url(4096),
      attestationObject: base64url(8192),
      authenticatorData: base64url(8192).optional(),
      publicKey: base64url(2048).optional(),
      publicKeyAlgorithm: z.number().int().optional(),
      transports: z
        .array(z.string().max(32))
        .max(10)
        .optional()
        .transform((list) =>
          (list ?? []).filter((t): t is AuthenticatorTransport =>
            (transportNames as readonly string[]).includes(t),
          ),
        ),
    }),
    clientExtensionResults: extensionResults,
    authenticatorAttachment: attachment,
  })
  .transform((value) => value as RegistrationResponseJSON)

/** An enrolment link's token: what `randomToken()` makes. */
export const enrolmentToken = z
  .string()
  .min(32)
  .max(100)
  .regex(/^[A-Za-z0-9_-]+$/)

/** Where to go next; checked again by `safeNext`. */
export const nextPath = z.string().max(MAX_NEXT_LENGTH).optional()

/** Logs a code only: never the request, its body, headers or anything about the person. */
export function logPasskeyCode(code: string) {
  console.error(JSON.stringify({ code: `passkey_${code}` }))
}

function readEnv(event: H3Event): PasskeyEnv {
  return authEnv(event) as PasskeyEnv
}

/** Stores the ceremony cookie, bound to this browser only. */
export function setCeremonyCookie(event: H3Event, binding: string) {
  setCookie(event, CEREMONY_COOKIE, binding, {
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    path: '/',
    maxAge: CEREMONY_SECONDS,
  })
}

/** Reads the ceremony cookie once and clears it, so a finish can't be retried with it. */
export function takeCeremonyCookie(event: H3Event): string | undefined {
  const value = getCookie(event, CEREMONY_COOKIE)
  deleteCookie(event, CEREMONY_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    path: '/',
  })
  return value
}

/** The per-network and global limits, keyed so they never share a count with a form. */
export async function requireWithinRateLimit(ctx: PasskeyContext, name: string) {
  const { env } = ctx
  if (!env.RATE_LIMIT_HMAC_KEY || !env.FORM_RATE_LIMITER || !env.FORM_GLOBAL_RATE_LIMITER) {
    throw new PasskeyRefusal(503, 'unavailable')
  }
  const allowed = await withinRateLimit({
    form: `auth:${name}`,
    // Used only to build the HMAC key; never stored or logged.
    ip: getRequestHeader(ctx.event, 'CF-Connecting-IP') ?? null,
    hmacKey: env.RATE_LIMIT_HMAC_KEY,
    perNetwork: env.FORM_RATE_LIMITER,
    global: env.FORM_GLOBAL_RATE_LIMITER,
  })
  if (!allowed) throw new PasskeyRefusal(429, 'rate_limited')
}

/**
 * A passkey route: checks the request, reads and validates its body, runs
 * `handle`, and answers refusals as `{ ok: false, error: <code> }`.
 */
export function definePasskeyRoute<S extends z.ZodType>(
  options: { maxBytes: number; body: S },
  handle: (ctx: PasskeyContext, body: z.output<S>) => Promise<Record<string, unknown>>,
) {
  return defineEventHandler(async (event) => {
    setResponseHeader(event, 'X-Robots-Tag', 'noindex, nofollow')
    setResponseHeader(event, 'Cache-Control', 'no-store')
    try {
      const env = readEnv(event)
      const request = toWebRequest(event)
      const site = { siteOrigin: env.SITE_ORIGIN ?? '', environment: env.KINMEET_ENV }
      if (
        !env.SITE_ORIGIN ||
        !isSameOriginJsonPost(request, (origin) => originAllowed(origin, site))
      ) {
        throw new PasskeyRefusal(403, 'forbidden')
      }
      const config = passkeyConfig(env, request.url)
      const store = await identityStoreFromEnv(env)
      if (!config || !store || !env.DB) throw new PasskeyRefusal(503, 'unavailable')

      const read = await readCappedBody(request, options.maxBytes)
      const json = read.ok ? parseJsonObject(read.text) : null
      const parsed = json?.ok ? options.body.safeParse(json.body) : null
      if (!parsed?.success) throw new PasskeyRefusal(400, 'bad_request')

      const ctx: PasskeyContext = {
        event,
        env,
        db: env.DB,
        store,
        config,
        now: Math.floor(Date.now() / 1000),
      }
      return { ok: true, ...(await handle(ctx, parsed.data)) }
    } catch (error) {
      const refusal =
        error instanceof PasskeyRefusal
          ? error
          : error instanceof IdentityError
            ? refusalFor(error)
            : null
      if (!refusal) throw error
      logPasskeyCode(error instanceof IdentityError ? error.code : refusal.code)
      setResponseStatus(event, refusal.status)
      return { ok: false, error: refusal.code, ...refusal.extra }
    }
  })
}

/**
 * The platform-signed-in actor behind this request, for the passkey
 * re-check. A Kinmeet mail session re-checks through mail instead
 * (`CONFIRM_PATH`), so it is refused here.
 */
export async function requirePlatformActor(ctx: PasskeyContext) {
  const found = await lookUpActor(ctx.event, {
    db: ctx.db,
    config: authConfig(ctx.env),
    store: ctx.store,
  })
  if (found.status === 'unavailable') throw new PasskeyRefusal(503, 'unavailable')
  if (found.status === 'signed_out') throw new PasskeyRefusal(401, 'signed_out')
  const personId = found.session.personId
  if (!personId) throw new PasskeyRefusal(403, 'not_a_passkey_session')
  return { actor: found.actor, personId, session: found.session }
}
