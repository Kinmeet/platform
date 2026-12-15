import type { D1Database } from '@cloudflare/workers-types'
import type { H3Event } from 'h3'
import { getRequestHeader, sendRedirect, setResponseHeader, setResponseStatus } from 'h3'
import { canSignIn, findPersonByOidcSub } from '../../identity/people'
import { identityStoreFromEnv, type IdentityStore } from '../../identity/store'
import { actorFromSession, personActor, type Actor } from '../auth/actor'
import { authConfig, authEnv, type AuthConfig } from '../auth/config'
import {
  ProviderUnavailable,
  clearSessionCookie,
  endSession,
  loadSession,
  sessionToken,
  type Session,
} from '../auth/sessions'
import { originAllowed } from '../forms/site-origin'

/** Paths that need a signed-in person: the admin pages and their API. */
export function isAdminPath(path: string): boolean {
  const clean = path.split('?')[0] ?? ''
  return /^\/(api\/)?admin(\/|$)/.test(clean)
}

const MAIL_PREFIX = 'mail:'

/** Where a signed-out visitor goes: the sign-in page, which offers every way in. */
export const SIGN_IN_PAGE = '/sign-in'

/**
 * A read of the admin API that the browser says did not come from our own
 * page, such as a link on another site. The session cookie is SameSite=Lax,
 * so such a link would still be signed in, and an audited read (an export,
 * opening a response) would be logged in that person's name for something
 * they did not mean to do. Our own pages always send `same-origin`; a client
 * that sends no `Sec-Fetch-Site` at all is let through, as for the forms
 * routes (docs/api/forms.md). The admin pages themselves stay reachable by
 * a link. The admin pages' fetches must stay `server: false`: in server
 * rendering the forwarded request would carry the page load's own
 * `Sec-Fetch-Site` and be refused.
 */
function isCrossSiteApiRead(event: H3Event): boolean {
  if (!event.path.startsWith('/api/admin/')) return false
  const fetchSite = getRequestHeader(event, 'Sec-Fetch-Site')
  return fetchSite !== undefined && fetchSite !== 'same-origin'
}

export function forbidden(event: H3Event) {
  setResponseStatus(event, 403)
  return { ok: false, error: 'forbidden' }
}

export type ActorLookup =
  | { status: 'ok'; actor: Actor; session: Session }
  | { status: 'signed_out' }
  | { status: 'unavailable' }

/**
 * The person behind this request's session cookie, whichever way they signed
 * in. A Kinmeet mail session is re-checked with mail when due; a platform
 * session is checked against `people` and `role_assignments` now. A session
 * whose person can no longer sign in, or holds no role, is ended here.
 */
export async function lookUpActor(
  event: H3Event,
  deps: { db: D1Database; config: AuthConfig | null; store: IdentityStore | null },
): Promise<ActorLookup> {
  const token = sessionToken(event)
  let session: Session | null
  try {
    session = await loadSession(deps.db, deps.config, token)
  } catch (error) {
    if (!(error instanceof ProviderUnavailable)) throw error
    return { status: 'unavailable' }
  }
  if (!session) return { status: 'signed_out' }
  if (session.personId === null) {
    // A Kinmeet mail session. Its roles still come from mail, but when it is matched to a
    // `people` row by `oidc_sub` the actor carries that person's id, so both of someone's
    // sessions map to one person (requireTwoPeople), and a suspended or closed person is out.
    const actor = actorFromSession(session)
    const sub = session.subject.startsWith(MAIL_PREFIX)
      ? session.subject.slice(MAIL_PREFIX.length)
      : null
    const person = deps.store && sub ? await findPersonByOidcSub(deps.store, sub) : null
    if (person && !canSignIn(person)) {
      if (token) await endSession(deps.db, deps.config, token)
      return { status: 'signed_out' }
    }
    return { status: 'ok', actor: { ...actor, personId: person?.id ?? null }, session }
  }
  if (!deps.store) return { status: 'unavailable' }
  const actor = await personActor(deps.store, session)
  if (!actor) {
    if (token) await endSession(deps.db, null, token)
    return { status: 'signed_out' }
  }
  return { status: 'ok', actor, session }
}

/**
 * Loads the signed-in person for an admin request and keeps them on the
 * event as `event.context.actor` (#174, #232). Returns `null` when the
 * request may go on, or the refusal to send. Fails closed: no sign-in
 * configuration at all, no session, or a provider or key that is missing
 * all refuse.
 *
 * Signing in proves who someone is; each route still checks the permission
 * its action needs (`requirePermission`).
 */
export async function guardAdminRequest(event: H3Event) {
  setResponseHeader(event, 'X-Robots-Tag', 'noindex, nofollow')
  const env = authEnv(event)
  const config = authConfig(env)
  const store = await identityStoreFromEnv(env)
  const unavailable = () => {
    setResponseStatus(event, 503)
    return { ok: false, error: 'sign_in_unavailable' }
  }
  if (!env.DB || (!config && !store)) {
    console.error(JSON.stringify({ code: 'sign_in_not_configured' }))
    return unavailable()
  }

  // Actions change data, so they must also come from our own admin page.
  if (event.method !== 'GET' && event.method !== 'HEAD') {
    const site = { siteOrigin: env.SITE_ORIGIN ?? '', environment: env.KINMEET_ENV }
    if (!env.SITE_ORIGIN || !originAllowed(getRequestHeader(event, 'Origin') ?? null, site)) {
      return forbidden(event)
    }
  } else if (isCrossSiteApiRead(event)) {
    return forbidden(event)
  }

  const found = await lookUpActor(event, { db: env.DB, config, store })
  if (found.status === 'unavailable') {
    console.error(JSON.stringify({ code: 'auth_provider_unavailable' }))
    return unavailable()
  }
  if (found.status === 'signed_out') {
    if (sessionToken(event)) clearSessionCookie(event)
    const path = event.path.split('?')[0] ?? '/admin'
    if (path.startsWith('/api/')) {
      setResponseStatus(event, 401)
      return { ok: false, error: 'signed_out', signIn: SIGN_IN_PAGE }
    }
    return sendRedirect(event, `${SIGN_IN_PAGE}?${new URLSearchParams({ next: path })}`, 302)
  }

  event.context.actor = found.actor
  return null
}
