import { defineEventHandler } from 'h3'
import { exchangeAuthorizationCode, refreshTokens } from '../../identity/provider/service'
import { nowSeconds } from '../../identity/store'
import {
  authenticateClient,
  oauthError,
  oauthJson,
  providerContext,
  providerUnavailable,
  readForm,
} from '../../utils/oauth/http'

/**
 * The token endpoint (#233, ADR-0016): the `authorization_code` grant with
 * PKCE, and the `refresh_token` grant, which rotates the refresh token and
 * ends its whole family if an old one comes back. Called by the client's
 * server, or by a public client from the browser, so it reads no cookie and
 * isn't behind the admin guard's same-origin rule; the client authenticates
 * itself instead.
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
  const now = nowSeconds()
  const grantType = form.get('grant_type')
  let result
  if (grantType === 'authorization_code') {
    const code = form.get('code')
    if (!code || code.length > 100) return oauthError(event, 'invalid_request', 'code is required')
    result = await exchangeAuthorizationCode(
      ctx.store,
      {
        issuer: ctx.issuer,
        client: auth.client,
        code,
        redirectUri: form.get('redirect_uri'),
        codeVerifier: form.get('code_verifier'),
      },
      now,
    )
  } else if (grantType === 'refresh_token') {
    const refreshToken = form.get('refresh_token')
    if (!refreshToken || refreshToken.length > 100) {
      return oauthError(event, 'invalid_request', 'refresh_token is required')
    }
    result = await refreshTokens(
      ctx.store,
      { issuer: ctx.issuer, client: auth.client, refreshToken },
      now,
    )
  } else {
    return oauthError(event, 'unsupported_grant_type', 'Use authorization_code or refresh_token')
  }
  if ('error' in result) {
    // access_denied is not a token endpoint error (RFC 6749 section 5.2):
    // invalid_grant tells the client to send the person to sign in again.
    if (result.error === 'invalid_request') {
      return oauthError(event, 'invalid_request', result.description)
    }
    return oauthError(event, 'invalid_grant', result.description)
  }
  return oauthJson(event, result)
})
