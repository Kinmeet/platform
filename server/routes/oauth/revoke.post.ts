import { defineEventHandler } from 'h3'
import { revokeRefreshToken } from '../../identity/provider/service'
import {
  authenticateClient,
  oauthError,
  oauthJson,
  providerContext,
  providerUnavailable,
  readForm,
} from '../../utils/oauth/http'

/**
 * Token revocation (RFC 7009; #233). A refresh token ends with its whole
 * family. Access tokens last 15 minutes and are not stored, so revoking one
 * does nothing, and an unknown token is answered the same way, as the RFC
 * asks, so the answer tells a caller nothing.
 */
export default defineEventHandler(async (event) => {
  const ctx = await providerContext(event)
  if (!ctx) return providerUnavailable(event)
  const form = await readForm(event)
  if (!form) {
    return oauthError(event, 'invalid_request', 'Send an application/x-www-form-urlencoded body')
  }
  const auth = await authenticateClient(event, ctx.store, form)
  if (!auth.ok) return auth.answer
  const token = form.get('token')
  if (!token) return oauthError(event, 'invalid_request', 'token is required')
  if (token.length <= 100) await revokeRefreshToken(ctx.store, auth.client, token)
  return oauthJson(event, {})
})
