/**
 * OpenID Connect discovery metadata (ADR-0016 "The provider").
 *
 * Ported from the Kinmeet mail fork's `/.well-known/openid-configuration`
 * route (AGPL-3.0) as a plain builder, so the route that serves it (#232
 * onwards) has nothing to decide. The endpoint paths are the fork's, so
 * Kinmeet mail's client needs only the new issuer.
 */
import { normaliseIssuer, SUPPORTED_SCOPES } from './service'

export const PROVIDER_PATHS = {
  authorization: '/oauth/authorize',
  token: '/oauth/token',
  userinfo: '/oauth/userinfo',
  jwks: '/oauth/jwks',
  revocation: '/oauth/revoke',
} as const

/** The discovery document for an issuer such as `https://kinmeet.org.uk`. */
export function discoveryDocument(issuer: string) {
  const base = normaliseIssuer(issuer)
  return {
    issuer: base,
    authorization_endpoint: `${base}${PROVIDER_PATHS.authorization}`,
    token_endpoint: `${base}${PROVIDER_PATHS.token}`,
    userinfo_endpoint: `${base}${PROVIDER_PATHS.userinfo}`,
    jwks_uri: `${base}${PROVIDER_PATHS.jwks}`,
    revocation_endpoint: `${base}${PROVIDER_PATHS.revocation}`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: ['ES256'],
    scopes_supported: [...SUPPORTED_SCOPES],
    claims_supported: [
      'sub',
      'iss',
      'aud',
      'exp',
      'iat',
      'auth_time',
      'nonce',
      'amr',
      'azp',
      'email',
      'email_verified',
      'name',
      'roles',
      'group_roles',
    ],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post', 'none'],
    revocation_endpoint_auth_methods_supported: [
      'client_secret_basic',
      'client_secret_post',
      'none',
    ],
    prompt_values_supported: ['none', 'login'],
    authorization_response_iss_parameter_supported: true,
    request_parameter_supported: false,
    request_uri_parameter_supported: false,
  }
}
