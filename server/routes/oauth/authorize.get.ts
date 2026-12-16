import { defineEventHandler, getRequestURL, sendRedirect, setResponseHeader } from 'h3'
import { findClient } from '../../identity/provider/clients'
import {
  authorisationResponseUrl,
  checkAuthorisationRequest,
  createAuthorizationCode,
  signInDecision,
} from '../../identity/provider/service'
import { nowSeconds } from '../../identity/store'
import { lookUpActor, SIGN_IN_PAGE } from '../../utils/admin/guard'
import { authConfig, authEnv } from '../../utils/auth/config'
import { MAX_NEXT_LENGTH } from '../../utils/auth/flow'
import { PASSKEY_CONFIRM_PAGE } from '../../utils/auth/passkey-routes'
import { AUTHORIZE_PATH, BLOCKED_PAGE, providerContext } from '../../utils/oauth/http'

/**
 * The authorisation endpoint (#233, ADR-0016): the code flow with PKCE
 * (S256) only. Ported from the Kinmeet mail fork's route (AGPL-3.0); the
 * checks themselves are in `server/identity/provider/service.ts`.
 *
 * - An unknown client, or a redirect URL it did not register, is never
 *   redirected to: the person sees the blocked page here.
 * - Every other error goes back to the client with `state` and `iss`.
 * - Nobody signed in: to the sign-in page, then back here.
 * - `prompt=login`, or a sign-in older than `max_age`: someone signed in
 *   with a platform passkey confirms it again (the step-up page); anyone
 *   else signs in again. Either way they come back here without `prompt`
 *   and `max_age`, so it can't loop, and the client sees the new
 *   `auth_time` in the ID token.
 * - Suspended or closed, or not one of the people the app is for: the
 *   blocked page (or `access_denied` to the client for `prompt=none`).
 *
 * The answer is always a redirect, reached by following a link, so the
 * policy's `form-action 'self'` never applies to the client's address.
 */
export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'X-Robots-Tag', 'noindex, nofollow')
  const blocked = (reason: string, retry?: string) => {
    const params = new URLSearchParams({ reason })
    if (retry) params.set('retry', retry)
    return sendRedirect(event, `${BLOCKED_PAGE}?${params}`, 302)
  }
  const ctx = await providerContext(event)
  if (!ctx) {
    console.error(JSON.stringify({ code: 'provider_not_configured' }))
    return blocked('unavailable')
  }
  const query = getRequestURL(event).searchParams
  const clientIds = query.getAll('client_id')
  const client = clientIds.length === 1 ? await findClient(ctx.store, clientIds[0]) : null
  const checked = checkAuthorisationRequest(client, query)
  if (!checked.ok && !checked.toClient) return blocked(checked.error)

  // From here on, the redirect URL is registered for the client, so errors go back to it
  // (RFC 6749 section 4.1.2.1), with the issuer (RFC 9207).
  const back = (params: Record<string, string>) => {
    const redirectUri = checked.ok ? checked.request.redirectUri : query.get('redirect_uri')!
    const state = checked.ok ? checked.request.state : query.get('state')
    return sendRedirect(
      event,
      authorisationResponseUrl(redirectUri, params, state, ctx.issuer),
      302,
    )
  }
  const fail = (error: string, description: string) =>
    back({ error, error_description: description })
  if (!checked.ok) return fail(checked.error, checked.description)
  const request = checked.request
  const silent = request.prompts.has('none')

  // Where to come back to after signing in: this request, without what asked for it.
  const retryQuery = new URLSearchParams(query)
  retryQuery.delete('prompt')
  retryQuery.delete('max_age')
  const retry = `${AUTHORIZE_PATH}?${retryQuery}`
  if (retry.length > MAX_NEXT_LENGTH) return fail('invalid_request', 'The request is too long')

  const env = authEnv(event)
  const found = await lookUpActor(event, {
    db: env.DB!,
    config: authConfig(env),
    store: ctx.store,
  })
  if (found.status === 'unavailable') {
    console.error(JSON.stringify({ code: 'auth_provider_unavailable' }))
    return silent
      ? fail('temporarily_unavailable', 'Sign-in is not available')
      : blocked('unavailable')
  }
  const session = found.status === 'ok' ? found.session : null
  const now = nowSeconds()
  const signIn = () => {
    // A platform session confirms with its passkey and stays signed in; anyone else signs in.
    const page = session?.personId ? PASSKEY_CONFIRM_PAGE : SIGN_IN_PAGE
    return sendRedirect(event, `${page}?${new URLSearchParams({ next: retry })}`, 302)
  }
  const decision = signInDecision({
    prompts: request.prompts,
    maxAge: request.maxAge,
    authTime: session ? Math.max(session.authTime, session.reassertedAt ?? 0) : null,
    now,
  })
  if (decision === 'login_required') return fail('login_required', 'A sign-in is needed')
  if (decision === 'sign_in' || !session || found.status !== 'ok') {
    return signIn()
  }
  // A Kinmeet mail session that matches no account on the platform.
  const personId = found.actor.personId
  if (!personId) {
    return silent ? fail('access_denied', 'No account') : blocked('no_account', retry)
  }

  const issued = await createAuthorizationCode(
    ctx.store,
    {
      client: request.client,
      personId,
      sessionId: session.idHash,
      redirectUri: request.redirectUri,
      codeChallenge: request.codeChallenge,
      scope: request.scope,
      nonce: request.nonce,
    },
    now,
  )
  if (issued.ok) return back({ code: issued.code })
  switch (issued.reason) {
    case 'login_required':
      return silent ? fail('login_required', 'A sign-in is needed') : signIn()
    case 'client_disabled':
      return fail('access_denied', 'This app is switched off')
    case 'account_disabled':
    case 'client_not_allowed':
      return silent ? fail('access_denied', 'Access refused') : blocked(issued.reason, retry)
  }
})
