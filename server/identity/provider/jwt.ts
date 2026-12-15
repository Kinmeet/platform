/**
 * Compact JWS with ES256 on Web Crypto, for the provider's tokens (ADR-0016).
 *
 * Ported nearly as it is from the Kinmeet mail fork (`server/lib/oidc/jwt.ts`,
 * AGPL-3.0). The base64url, SHA-256 and PKCE helpers already in
 * `server/utils/auth/crypto.ts` are reused rather than copied again.
 *
 * Only ES256 is accepted, whatever a token's header says, so no "alg: none"
 * or key-confusion trick can get through.
 */
import { base64url, fromBase64url } from '../../utils/auth/crypto'

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })

export const ES256_PARAMS = { name: 'ECDSA', namedCurve: 'P-256' } as const
const ES256 = { name: 'ECDSA', hash: 'SHA-256' } as const

export interface JwtHeader {
  alg: 'ES256'
  kid: string
  typ: string
}

export type JwtPayload = Record<string, unknown>

export interface SigningKey {
  kid: string
  privateKey: CryptoKey
}

function encodeJson(value: unknown): string {
  return base64url(encoder.encode(JSON.stringify(value)))
}

/** Signs a payload; `typ` is `JWT` for ID tokens and `at+jwt` for access tokens (RFC 9068). */
export async function signJwt(payload: JwtPayload, key: SigningKey, typ = 'JWT'): Promise<string> {
  const header: JwtHeader = { alg: 'ES256', kid: key.kid, typ }
  const signingInput = `${encodeJson(header)}.${encodeJson(payload)}`
  const signature = await crypto.subtle.sign(ES256, key.privateKey, encoder.encode(signingInput))
  return `${signingInput}.${base64url(new Uint8Array(signature))}`
}

/**
 * Checks a token's signature against the key its `kid` names, and returns
 * the header and payload. Claims (issuer, audience, expiry) are the
 * caller's to check. Anything malformed gives `null`, never an error.
 */
export async function verifyJwt(
  token: string,
  findKey: (kid: string) => Promise<CryptoKey | null>,
): Promise<{ header: JwtHeader; payload: JwtPayload } | null> {
  const parts = token.split('.')
  if (parts.length !== 3 || token.length > 16_384) return null
  const [head, body, signature] = parts as [string, string, string]
  try {
    const header = JSON.parse(decoder.decode(fromBase64url(head))) as Partial<JwtHeader>
    if (!header || header.alg !== 'ES256' || typeof header.kid !== 'string') return null
    const key = await findKey(header.kid)
    if (!key) return null
    const valid = await crypto.subtle.verify(
      ES256,
      key,
      fromBase64url(signature),
      encoder.encode(`${head}.${body}`),
    )
    if (!valid) return null
    const payload: unknown = JSON.parse(decoder.decode(fromBase64url(body)))
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
    return { header: header as JwtHeader, payload: payload as JwtPayload }
  } catch {
    return null
  }
}

/** Compares two strings in time that depends only on their length. */
export function timingSafeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false
  let difference = 0
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index)
  }
  return difference === 0
}
