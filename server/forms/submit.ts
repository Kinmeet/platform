import type { H3Event } from 'h3'
import { getRequestHeader, getRouterParam, toWebRequest } from 'h3'
import { z } from 'zod'
import { LOCALES } from '../../shared/forms/engine'
import { needsTurnstile } from '../../shared/forms/policy'
import { localesOf } from '../../shared/forms/settings'
import { useDb } from '../utils/db/env'
import { formEnv, logFormCode } from '../utils/forms/handler'
import { isSameOriginJsonPost, parseJsonObject, readCappedBody } from '../utils/forms/request'
import { withinRateLimit } from '../utils/forms/rate-limit'
import { hostnameAllowed, originAllowed } from '../utils/forms/site-origin'
import { verifyTurnstile } from '../utils/forms/turnstile'
import { hasSubmission, isOpen, storeResponse } from './responses'
import { sealedDbFromEvent } from './sealing'
import { findFormBySlug, usableLiveVersion } from './store'
import { heldBackByRole } from '../volunteer-roles/store'

/**
 * The largest body a response may have: the engine's own limit on what one person's answers
 * come to, with room for the envelope. Matched in `shared/routes.ts`.
 */
export const RESPONSE_BODY_CAP = 160 * 1024

const envelope = z.strictObject({
  submissionId: z.uuid(),
  version: z.int().min(1),
  locale: z.enum(LOCALES),
  answers: z.record(z.string().max(160), z.unknown()),
  turnstileToken: z.string().max(4096).optional(),
})

export type SubmitReply =
  | { status: 201 | 200; body: { ok: true; result: 'received' } }
  | { status: 200; body: { ok: true; result: 'ended'; ending: string } }
  | {
      status: 422
      body: { ok: false; error: 'invalid'; issues: Record<string, { rule: string }[]> }
    }
  | { status: 403; body: { ok: false; error: 'turnstile_failed' } }
  | {
      status: 400 | 404 | 409 | 429 | 503
      body: {
        ok: false
        error:
          | 'bad_request'
          | 'not_found'
          | 'closed'
          | 'version_changed'
          | 'full'
          | 'rate_limited'
          | 'unavailable'
      }
    }

const fail = <S extends 400 | 404 | 409 | 429 | 503>(
  status: S,
  error:
    | 'bad_request'
    | 'not_found'
    | 'closed'
    | 'version_changed'
    | 'full'
    | 'rate_limited'
    | 'unavailable',
): SubmitReply => ({ status, body: { ok: false, error } })

/**
 * One response to an ADR-0011 form, in the same order of checks as every form
 * (docs/api/forms.md): origin and content type, the form, size, rate limit, shape, Turnstile on a
 * public form, then the engine, then store. Nothing about the connection is kept, and errors are
 * logged as codes only.
 */
export async function submitResponse(event: H3Event): Promise<SubmitReply> {
  let env
  try {
    env = formEnv(event)
  } catch {
    logFormCode('response_env_missing')
    return fail(503, 'unavailable')
  }
  const slug = (getRouterParam(event, 'slug') ?? '').toLowerCase()
  const site = { siteOrigin: env.SITE_ORIGIN, environment: env.KINMEET_ENV }
  try {
    const request = toWebRequest(event)
    if (!isSameOriginJsonPost(request, (origin) => originAllowed(origin, site)))
      return fail(400, 'bad_request')
    const db = useDb(event)
    // Without the standard-tier keys nothing can be stored (ADR-0015), so refuse before anything
    // else is asked, as for any other missing setting.
    const sdb = await sealedDbFromEvent(event, db)
    if (!sdb) {
      logFormCode('response_env_missing')
      return fail(503, 'unavailable')
    }
    const form = await findFormBySlug(db, slug)
    if (!form || form.liveVersion === null) return fail(404, 'not_found')
    // A volunteer role's application is answered only while the role is open (ADR-0020).
    if (await heldBackByRole(db, form.slug)) return fail(404, 'not_found')
    const version = await usableLiveVersion(db, form)
    // Forms for signed-in people are not answered here: this route has no sign-in, so they
    // wait for a route that checks it, rather than taking anyone without a spam check. Checked
    // before whether it is open, so this route and reading the form answer the same.
    if (!version || version.settings.audience !== 'anyone') return fail(404, 'not_found')

    const read = await readCappedBody(request, RESPONSE_BODY_CAP)
    if (!read.ok) return fail(400, 'bad_request')
    const allowed = await withinRateLimit({
      form: `f:${form.slug}`,
      // Used only to build the HMAC key; never stored or logged.
      ip: getRequestHeader(event, 'CF-Connecting-IP') ?? null,
      hmacKey: env.RATE_LIMIT_HMAC_KEY,
      perNetwork: env.FORM_RATE_LIMITER,
      global: env.FORM_GLOBAL_RATE_LIMITER,
    })
    if (!allowed) return fail(429, 'rate_limited')

    const json = parseJsonObject(read.text)
    const parsed = json.ok ? envelope.safeParse(json.body) : null
    if (!parsed?.success) return fail(400, 'bad_request')
    const input = parsed.data
    if (!(localesOf(version.settings) as readonly string[]).includes(input.locale))
      return fail(400, 'bad_request')

    if (needsTurnstile(version.settings)) {
      const turnstile = await verifyTurnstile({
        secret: env.TURNSTILE_SECRET_KEY,
        token: input.turnstileToken ?? '',
        hostnameAllowed: (hostname) => hostnameAllowed(hostname, site),
        expectedAction: form.slug,
        acceptTestAction: site.environment === 'local',
      })
      if (turnstile === 'failed')
        return { status: 403, body: { ok: false, error: 'turnstile_failed' } }
      if (turnstile === 'unavailable') {
        logFormCode('response_turnstile_unavailable')
        return fail(503, 'unavailable')
      }
    }

    // A retry of answers already stored is answered as sent, even if the form has since filled,
    // closed or moved on a version. Looked up only after Turnstile, so ids can't be probed.
    if (await hasSubmission(db, form.id, input.submissionId))
      return { status: 200, body: { ok: true, result: 'received' } }
    if (!isOpen(form))
      return fail(
        409,
        form.responseCap !== null && form.responseCount >= form.responseCap ? 'full' : 'closed',
      )
    if (input.version !== version.number) return fail(409, 'version_changed')

    const outcome = await storeResponse(sdb, form, version, {
      submissionId: input.submissionId,
      locale: input.locale,
      answers: input.answers as never,
    })
    switch (outcome.result) {
      case 'stored':
        return { status: 201, body: { ok: true, result: 'received' } }
      case 'duplicate':
        return { status: 200, body: { ok: true, result: 'received' } }
      case 'ended':
        return { status: 200, body: { ok: true, result: 'ended', ending: outcome.ending } }
      case 'full':
        return fail(409, 'full')
      case 'refused':
        logFormCode('response_store_refused')
        return fail(503, 'unavailable')
      case 'invalid':
        // Rule names only: the page shows its own words, or the author's from the definition.
        return {
          status: 422,
          body: {
            ok: false,
            error: 'invalid',
            issues: Object.fromEntries(
              Object.entries(outcome.issues).map(([path, list]) => [
                path,
                list.map((i) => ({ rule: i.rule })),
              ]),
            ),
          },
        }
    }
  } catch {
    logFormCode('response_unavailable')
    return fail(503, 'unavailable')
  }
}
