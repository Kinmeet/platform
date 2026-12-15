import {
  defineEventHandler,
  getQuery,
  sendRedirect,
  setResponseHeader,
  setResponseStatus,
} from 'h3'
import { authConfig, authEnv } from '../../utils/auth/config'
import { pkceChallenge, randomToken, sha256Hex } from '../../utils/auth/crypto'
import { safeNext, saveFlow, siteOriginOf } from '../../utils/auth/flow'
import { authoriseUrl } from '../../utils/auth/oidc'
import { PERSON_SUBJECT, sessionToken } from '../../utils/auth/sessions'
import { PASSKEY_CONFIRM_PAGE } from '../../utils/auth/passkey-routes'

/**
 * Starts signing in through Kinmeet mail (#174). `?confirm=1` asks for a
 * fresh passkey sign-in, for the re-check before sensitive actions.
 * `?next=/admin/...` is where to come back to.
 *
 * Someone signed in with a platform passkey confirms with that passkey on
 * the platform instead (ADR-0016 "Step-up"), so `?confirm=1` sends them to
 * the passkey confirm page. That way every screen keeps using the one
 * `CONFIRM_PATH`, whichever way the person signed in.
 */
export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'X-Robots-Tag', 'noindex, nofollow')
  const env = authEnv(event)
  const query = getQuery(event)
  const token = sessionToken(event)
  if (query.confirm === '1' && env.DB && token && token.length <= 100) {
    const row = await env.DB.prepare(
      'SELECT subject FROM sessions WHERE id_hash = ? AND expires_at > ?',
    )
      .bind(await sha256Hex(token), Math.floor(Date.now() / 1000))
      .first<{ subject: string }>()
    if (row?.subject.startsWith(PERSON_SUBJECT)) {
      const next = new URLSearchParams({ next: safeNext(query.next) })
      return sendRedirect(event, `${PASSKEY_CONFIRM_PAGE}?${next}`, 302)
    }
  }
  const config = authConfig(env)
  const origin = siteOriginOf(event, env)
  if (!config || !origin) {
    console.error(JSON.stringify({ code: 'sign_in_not_configured' }))
    setResponseStatus(event, 503)
    return { ok: false, error: 'sign_in_unavailable' }
  }
  const flow = {
    state: randomToken(),
    nonce: randomToken(),
    verifier: randomToken(),
    next: safeNext(query.next),
    confirm: query.confirm === '1',
    redirectUri: `${origin}/api/auth/callback`,
    startedAt: Math.floor(Date.now() / 1000),
  }
  let url: string
  try {
    url = await authoriseUrl(config, {
      state: flow.state,
      nonce: flow.nonce,
      challenge: await pkceChallenge(flow.verifier),
      redirectUri: flow.redirectUri,
      fresh: flow.confirm,
    })
  } catch {
    console.error(JSON.stringify({ code: 'auth_provider_unavailable' }))
    return sendRedirect(event, '/sign-in?problem=unavailable', 302)
  }
  await saveFlow(event, config, flow)
  return sendRedirect(event, url, 302)
})
