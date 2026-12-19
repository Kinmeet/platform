import {
  defineEventHandler,
  getQuery,
  sendRedirect,
  setResponseHeader,
  setResponseStatus,
} from 'h3'
import { authConfig, authEnv } from '../../utils/auth/config'
import { takeFlow } from '../../utils/auth/flow'
import {
  ProviderRefused,
  exchangeCode,
  isPasskey,
  revokeToken,
  verifyIdToken,
} from '../../utils/auth/oidc'
import {
  admissible,
  endSession,
  loadSession,
  recordReassertion,
  sessionToken,
  setSessionCookie,
  startSession,
  subjectId,
} from '../../utils/auth/sessions'
import { unseal } from '../../utils/auth/crypto'
import { syncMailPerson } from '../../utils/auth/mail-person'
import { identityStoreFromEnv } from '../../identity/store'

/** How recent a passkey sign-in must be to count as the re-check. */
const CONFIRM_WITHIN_SECONDS = 2 * 60

/**
 * Where Kinmeet mail sends the browser back (#174). Checks the round trip,
 * swaps the code for tokens, checks the ID token, then starts a session or
 * records a passkey re-check. Problems go to /sign-in, which says what to do.
 */
export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'X-Robots-Tag', 'noindex, nofollow')
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const env = authEnv(event)
  const config = authConfig(env)
  if (!config || !env.DB) {
    setResponseStatus(event, 503)
    return { ok: false, error: 'sign_in_unavailable' }
  }
  const db = env.DB
  const now = Math.floor(Date.now() / 1000)
  const problem = (code: string) => sendRedirect(event, `/sign-in?problem=${code}`, 302)

  const flow = await takeFlow(event, config, now)
  const query = getQuery(event)
  if (!flow || typeof query.state !== 'string' || query.state !== flow.state) {
    return problem('expired')
  }
  if (typeof query.error === 'string') {
    return problem(query.error === 'access_denied' ? 'no_role' : 'refused')
  }
  if (typeof query.code !== 'string' || query.code.length > 512) return problem('refused')

  let tokens
  let claims
  try {
    tokens = await exchangeCode(config, {
      code: query.code,
      verifier: flow.verifier,
      redirectUri: flow.redirectUri,
    })
    claims = await verifyIdToken(config, tokens.idToken, { nonce: flow.nonce, now })
  } catch (error) {
    if (error instanceof ProviderRefused) return problem('refused')
    console.error(JSON.stringify({ code: 'auth_provider_unavailable' }))
    return problem('unavailable')
  }

  const verdict = admissible(config, claims)
  if (!verdict.ok) {
    await revokeToken(config, tokens.refreshToken)
    return problem(verdict.reason)
  }

  const existingToken = sessionToken(event)
  if (flow.confirm && existingToken) {
    const session = await loadSession(db, config, existingToken, now).catch(() => null)
    if (session && session.subject === subjectId(claims.sub)) {
      if (!isPasskey(claims.amr) || now - claims.authTime > CONFIRM_WITHIN_SECONDS) {
        await revokeToken(config, tokens.refreshToken)
        return problem('passkey_required')
      }
      const oldCipher = await recordReassertion(db, config, session, {
        claims,
        roles: verdict.roles,
        refreshToken: tokens.refreshToken,
        now,
      })
      const oldRefresh = await unseal<string>(config.secret, 'refresh-token', oldCipher)
      if (oldRefresh) await revokeToken(config, oldRefresh)
      return sendRedirect(event, flow.next, 302)
    }
  }

  // Keep a People record in step with the mail account (the founder, 17 December 2026).
  // Never stops the sign-in: a failure is logged and the session starts anyway.
  const store = await identityStoreFromEnv(env).catch(() => null)
  if (!store) console.error(JSON.stringify({ code: 'mail_person_sync_unavailable' }))
  else {
    await syncMailPerson(store, {
      claims,
      roles: verdict.roles,
      domain: config.addressDomain,
      now,
    })
  }

  // A new sign-in replaces whatever session this browser had.
  if (existingToken) await endSession(db, config, existingToken)
  const token = await startSession(db, config, {
    claims,
    roles: verdict.roles,
    refreshToken: tokens.refreshToken,
    now,
  })
  setSessionCookie(event, token)
  return sendRedirect(event, flow.next, 302)
})
