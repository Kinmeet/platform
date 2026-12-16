import { defineEventHandler, getRequestHeader, setResponseHeader } from 'h3'
import { userInfo, verifyAccessToken } from '../../identity/provider/service'
import { nowSeconds } from '../../identity/store'
import {
  authScheme,
  oauthJson,
  preflight,
  providerContext,
  providerUnavailable,
} from '../../utils/oauth/http'

/**
 * UserInfo (#233, ADR-0016): who an access token belongs to, with their
 * roles read now, so a change shows before the token runs out. GET or POST
 * with the token in the `Authorization` header only, never in the address,
 * so it can't end up in a log. Anyone suspended, closed or no longer
 * allowed to use the client gets `invalid_token`.
 */
export default defineEventHandler(async (event) => {
  if (event.method === 'OPTIONS') return preflight(event, 'GET, POST')
  if (event.method !== 'GET' && event.method !== 'POST') {
    setResponseHeader(event, 'Allow', 'GET, POST, OPTIONS')
    return oauthJson(event, { error: 'invalid_request' }, 405)
  }
  const ctx = await providerContext(event)
  if (!ctx) return providerUnavailable(event)
  const unauthorised = (error: 'invalid_request' | 'invalid_token') => {
    setResponseHeader(event, 'WWW-Authenticate', `Bearer error="${error}"`)
    return oauthJson(event, { error }, 401)
  }
  const token = authScheme(getRequestHeader(event, 'Authorization'), 'bearer')
  if (!token) return unauthorised('invalid_request')
  const now = nowSeconds()
  const claims = await verifyAccessToken(ctx.store, ctx.issuer, token, now)
  if (!claims) return unauthorised('invalid_token')
  const info = await userInfo(ctx.store, claims, now)
  if (!info) return unauthorised('invalid_token')
  return oauthJson(event, info)
})
