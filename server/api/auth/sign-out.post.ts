import type { H3Event } from 'h3'
import { defineEventHandler, getRequestHeader, sendRedirect, setResponseStatus } from 'h3'
import { authConfig, authEnv } from '../../utils/auth/config'
import { clearSessionCookie, endSession, sessionToken } from '../../utils/auth/sessions'
import { originAllowed } from '../../utils/forms/site-origin'

/**
 * Signs out of the platform (#174): deletes the session and ends its refresh
 * token at Kinmeet mail. The mail session itself is left alone.
 *
 * The admin bar's Sign out is a plain form (#208), so this answers two kinds
 * of request. A script (`$fetch`) gets JSON. A form post, made without
 * JavaScript or before the page's scripts have loaded, is a navigation: it
 * gets a 303 to the home page, or back to the admin home to say signing out
 * didn't work, never raw JSON.
 */
export default defineEventHandler(async (event) => {
  const env = authEnv(event)
  const navigation = isNavigation(event)
  if (!env.SITE_ORIGIN || !fromOurSite(event, env.SITE_ORIGIN, env.KINMEET_ENV)) {
    if (navigation) return sendRedirect(event, '/admin?sign_out=refused', 303)
    setResponseStatus(event, 403)
    return { ok: false, error: 'forbidden' }
  }
  const token = sessionToken(event)
  if (token && env.DB) await endSession(env.DB, authConfig(env), token)
  clearSessionCookie(event)
  if (navigation) return sendRedirect(event, '/', 303)
  return { ok: true }
})

/**
 * True when the request comes from a page on this site. Normally that is the
 * `Origin` header. Our `Referrer-Policy: no-referrer` makes browsers send
 * `Origin: null` on a form post, though, so then the browser's own
 * `Sec-Fetch-Site: same-origin` is accepted instead (#249). A page can't set
 * that header, so it is as strong as the origin check; anything else is
 * refused.
 */
function fromOurSite(event: H3Event, siteOrigin: string, environment: string | undefined) {
  const origin = getRequestHeader(event, 'Origin')
  if (origin !== undefined && origin !== 'null') {
    return originAllowed(origin, { siteOrigin, environment })
  }
  return getRequestHeader(event, 'Sec-Fetch-Site') === 'same-origin'
}

/** True for a form post the browser shows as a page, rather than a script's request. */
function isNavigation(event: H3Event) {
  const mode = getRequestHeader(event, 'Sec-Fetch-Mode')
  if (mode) return mode === 'navigate'
  return (getRequestHeader(event, 'Accept') ?? '').includes('text/html')
}
