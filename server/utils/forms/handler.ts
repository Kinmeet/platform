import type { H3Event } from 'h3'
import type { RateLimiter } from './rate-limit'

/**
 * Worker bindings and secrets the form routes use. Secrets are set per
 * environment with `wrangler secret put`; limiters are in `wrangler.jsonc`.
 */
export interface FormEnv {
  /** This environment's site: exact for staging and live, a pattern for Previews. */
  SITE_ORIGIN: string
  /** `local`, `preview`, `staging` or `live`; only `preview` allows a pattern. */
  KINMEET_ENV?: string
  TURNSTILE_SECRET_KEY: string
  RATE_LIMIT_HMAC_KEY: string
  FORM_RATE_LIMITER: RateLimiter
  FORM_GLOBAL_RATE_LIMITER: RateLimiter
}

export function formEnv(event: H3Event): FormEnv {
  const env = (event.context as { cloudflare?: { env?: Partial<FormEnv> } }).cloudflare?.env
  if (
    !env?.SITE_ORIGIN ||
    !env.TURNSTILE_SECRET_KEY ||
    !env.RATE_LIMIT_HMAC_KEY ||
    !env.FORM_RATE_LIMITER ||
    !env.FORM_GLOBAL_RATE_LIMITER
  ) {
    throw new Error('form_env_missing')
  }
  return env as FormEnv
}

/** Logs a code only: never the request, its body, headers or anything typed. */
export function logFormCode(code: string) {
  console.error(JSON.stringify({ code }))
}
