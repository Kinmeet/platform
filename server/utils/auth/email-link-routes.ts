/**
 * What the email-link routes under `/api/auth/email-link/` share (#232,
 * ADR-0016 "Signing in").
 *
 * - **Same origin only:** a JSON POST whose `Origin` is this environment's
 *   site, as for the passkey routes and forms.
 * - **Fail closed:** no database, no standard-tier keys or no rate-limit
 *   settings answer 503. The request route also needs the mailer.
 * - **Strict, small bodies,** checked with zod; anything else is a 400.
 * - **Errors log a code only,** never a body, header, address, link or name.
 */
import type { D1Database } from '@cloudflare/workers-types'
import type { H3Event } from 'h3'
import {
  defineEventHandler,
  getRequestHeader,
  setResponseHeader,
  setResponseStatus,
  toWebRequest,
} from 'h3'
import { z } from 'zod'
import { IdentityError, identityStoreFromEnv, type IdentityStore } from '../../identity/store'
import { isSameOriginJsonPost, parseJsonObject, readCappedBody } from '../forms/request'
import { withinRateLimit } from '../forms/rate-limit'
import { originAllowed } from '../forms/site-origin'
import type { SignInMailerEnv } from '../email/sign-in-link'
import { authEnv } from './config'
import type { PasskeyEnv } from './passkey-routes'

/** An email link's token: what `randomToken()` makes. */
export const linkToken = z
  .string()
  .min(32)
  .max(100)
  .regex(/^[A-Za-z0-9_-]+$/)

/** Both routes take a small body: an address, or a token. */
export const EMAIL_LINK_BODY_CAP = 1024

export type EmailLinkEnv = PasskeyEnv & SignInMailerEnv

export interface EmailLinkContext {
  event: H3Event
  env: EmailLinkEnv
  db: D1Database
  store: IdentityStore
  now: number
}

/** A refusal with a status and a code the page knows how to explain. */
export class EmailLinkRefusal extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code)
    this.name = 'EmailLinkRefusal'
  }
}

function refusalFor(error: IdentityError): EmailLinkRefusal {
  switch (error.code) {
    case 'email_link_invalid':
      return new EmailLinkRefusal(410, 'link_expired')
    case 'cannot_sign_in':
    case 'person_not_found':
      return new EmailLinkRefusal(403, 'cannot_sign_in')
    default:
      return new EmailLinkRefusal(400, 'failed')
  }
}

/** Logs a code only: never the request, its body, headers or anything about the person. */
export function logEmailLinkCode(code: string) {
  console.error(JSON.stringify({ code: `email_link_${code}` }))
}

/** The per-network and global limits, keyed so they never share a count with a form. */
export async function requireWithinNetworkLimit(ctx: EmailLinkContext, name: string) {
  const { env } = ctx
  if (!env.RATE_LIMIT_HMAC_KEY || !env.FORM_RATE_LIMITER || !env.FORM_GLOBAL_RATE_LIMITER) {
    throw new EmailLinkRefusal(503, 'unavailable')
  }
  const allowed = await withinRateLimit({
    form: `auth:${name}`,
    // Used only to build the HMAC key; never stored or logged.
    ip: getRequestHeader(ctx.event, 'CF-Connecting-IP') ?? null,
    hmacKey: env.RATE_LIMIT_HMAC_KEY,
    perNetwork: env.FORM_RATE_LIMITER,
    global: env.FORM_GLOBAL_RATE_LIMITER,
  })
  if (!allowed) throw new EmailLinkRefusal(429, 'rate_limited')
}

/**
 * An email-link route: checks the request, reads and validates its body,
 * runs `handle`, and answers refusals as `{ ok: false, error: <code> }`.
 */
export function defineEmailLinkRoute<S extends z.ZodType>(
  body: S,
  handle: (ctx: EmailLinkContext, body: z.output<S>) => Promise<Record<string, unknown>>,
) {
  return defineEventHandler(async (event) => {
    setResponseHeader(event, 'X-Robots-Tag', 'noindex, nofollow')
    setResponseHeader(event, 'Cache-Control', 'no-store')
    try {
      const env = authEnv(event) as EmailLinkEnv
      const request = toWebRequest(event)
      const site = { siteOrigin: env.SITE_ORIGIN ?? '', environment: env.KINMEET_ENV }
      if (
        !env.SITE_ORIGIN ||
        !isSameOriginJsonPost(request, (origin) => originAllowed(origin, site))
      ) {
        throw new EmailLinkRefusal(403, 'forbidden')
      }
      const store = await identityStoreFromEnv(env)
      if (!store || !env.DB) throw new EmailLinkRefusal(503, 'unavailable')

      const read = await readCappedBody(request, EMAIL_LINK_BODY_CAP)
      const json = read.ok ? parseJsonObject(read.text) : null
      const parsed = json?.ok ? body.safeParse(json.body) : null
      if (!parsed?.success) throw new EmailLinkRefusal(400, 'bad_request')

      const ctx: EmailLinkContext = {
        event,
        env,
        db: env.DB,
        store,
        now: Math.floor(Date.now() / 1000),
      }
      return { ok: true, ...(await handle(ctx, parsed.data)) }
    } catch (error) {
      const refusal =
        error instanceof EmailLinkRefusal
          ? error
          : error instanceof IdentityError
            ? refusalFor(error)
            : null
      if (!refusal) throw error
      logEmailLinkCode(error instanceof IdentityError ? error.code : refusal.code)
      setResponseStatus(event, refusal.status)
      return { ok: false, error: refusal.code }
    }
  })
}
