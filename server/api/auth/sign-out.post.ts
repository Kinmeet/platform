import { defineEventHandler, getRequestHeader, setResponseStatus } from 'h3'
import { authConfig, authEnv } from '../../utils/auth/config'
import { clearSessionCookie, endSession, sessionToken } from '../../utils/auth/sessions'
import { originAllowed } from '../../utils/forms/site-origin'

/**
 * Signs out of the platform (#174): deletes the session and ends its refresh
 * token at Kinmeet mail. The mail session itself is left alone.
 */
export default defineEventHandler(async (event) => {
  const env = authEnv(event)
  const site = { siteOrigin: env.SITE_ORIGIN ?? '', environment: env.KINMEET_ENV }
  if (!env.SITE_ORIGIN || !originAllowed(getRequestHeader(event, 'Origin') ?? null, site)) {
    setResponseStatus(event, 403)
    return { ok: false, error: 'forbidden' }
  }
  const token = sessionToken(event)
  if (token && env.DB) await endSession(env.DB, authConfig(env), token)
  clearSessionCookie(event)
  return { ok: true }
})
