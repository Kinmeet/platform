import {
  defineEventHandler,
  getQuery,
  sendRedirect,
  setResponseHeader,
  setResponseStatus,
} from 'h3'
import { authConfig, authEnv } from '../../utils/auth/config'
import { pkceChallenge, randomToken } from '../../utils/auth/crypto'
import { safeNext, saveFlow, siteOriginOf } from '../../utils/auth/flow'
import { authoriseUrl } from '../../utils/auth/oidc'

/**
 * Starts signing in through Kinmeet mail (#174). `?confirm=1` asks for a
 * fresh passkey sign-in, for the re-check before sensitive actions.
 * `?next=/admin/...` is where to come back to.
 */
export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'X-Robots-Tag', 'noindex, nofollow')
  const env = authEnv(event)
  const config = authConfig(env)
  const origin = siteOriginOf(event, env)
  if (!config || !origin) {
    console.error(JSON.stringify({ code: 'sign_in_not_configured' }))
    setResponseStatus(event, 503)
    return { ok: false, error: 'sign_in_unavailable' }
  }
  const query = getQuery(event)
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
