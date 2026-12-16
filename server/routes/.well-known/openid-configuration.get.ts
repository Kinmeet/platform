import { defineEventHandler, setResponseHeaders } from 'h3'
import { discoveryDocument } from '../../identity/provider/discovery'
import { authEnv } from '../../utils/auth/config'
import { siteOriginOf } from '../../utils/auth/flow'
import { providerUnavailable } from '../../utils/oauth/http'

/**
 * OpenID Connect discovery (#233, ADR-0016). Public metadata, the same for
 * everyone, so any origin may read it and it may be cached for five minutes.
 * The issuer is this environment's own site origin.
 */
export default defineEventHandler((event) => {
  const issuer = siteOriginOf(event, authEnv(event))
  if (!issuer) return providerUnavailable(event)
  setResponseHeaders(event, {
    'Cache-Control': 'public, max-age=300',
    'Access-Control-Allow-Origin': '*',
    'X-Robots-Tag': 'noindex, nofollow',
  })
  return discoveryDocument(issuer)
})
