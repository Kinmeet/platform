import type { H3Event } from 'h3'
import { getRequestHeader, sendRedirect, setResponseHeader, setResponseStatus } from 'h3'
import { actorFromSession } from '../auth/actor'
import { authConfig, authEnv } from '../auth/config'
import {
  ProviderUnavailable,
  clearSessionCookie,
  loadSession,
  sessionToken,
} from '../auth/sessions'
import { originAllowed } from '../forms/site-origin'

/** Paths that need a signed-in person: the admin pages and their API. */
export function isAdminPath(path: string): boolean {
  const clean = path.split('?')[0] ?? ''
  return /^\/(api\/)?admin(\/|$)/.test(clean)
}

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

/**
 * Loads the signed-in person for an admin request and keeps them on the
 * event as `event.context.actor` (#174). Returns `null` when the request may
 * go on, or the refusal to send. Fails closed: no sign-in configuration, no
 * session, or a provider that cannot be reached all refuse.
 *
 * Signing in proves who someone is; each route still checks the permission
 * its action needs (`requirePermission`).
 */
export async function guardAdminRequest(event: H3Event) {
  setResponseHeader(event, 'X-Robots-Tag', 'noindex, nofollow')
  const env = authEnv(event)
  const config = authConfig(env)
  if (!config || !env.DB) {
    console.error(JSON.stringify({ code: 'sign_in_not_configured' }))
    setResponseStatus(event, 503)
    return { ok: false, error: 'sign_in_unavailable' }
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

  let session
  try {
    session = await loadSession(env.DB, config, sessionToken(event))
  } catch (error) {
    if (!(error instanceof ProviderUnavailable)) throw error
    console.error(JSON.stringify({ code: 'auth_provider_unavailable' }))
    setResponseStatus(event, 503)
    return { ok: false, error: 'sign_in_unavailable' }
  }

  if (!session) {
    if (sessionToken(event)) clearSessionCookie(event)
    const path = event.path.split('?')[0] ?? '/admin'
    if (path.startsWith('/api/')) {
      setResponseStatus(event, 401)
      return { ok: false, error: 'signed_out', signIn: '/api/auth/sign-in' }
    }
    return sendRedirect(event, `/api/auth/sign-in?${new URLSearchParams({ next: path })}`, 302)
  }

  event.context.actor = actorFromSession(session)
  return null
}
