/**
 * Small Web Crypto helpers for sign-in (#174). Standard primitives only
 * (security.md): SHA-256, HKDF and AES-256-GCM.
 */

const encoder = new TextEncoder()

export function base64url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromBase64url(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4))
  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

/** A random URL-safe value with 256 bits of entropy. */
export function randomToken(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)))
}

export async function sha256(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)))
}

export async function sha256Hex(value: string): Promise<string> {
  return Array.from(await sha256(value), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** The PKCE S256 challenge for a verifier (RFC 7636). */
export async function pkceChallenge(verifier: string): Promise<string> {
  return base64url(await sha256(verifier))
}

/** Purposes for keys derived from AUTH_SECRET, so one key never does two jobs. */
export type SealPurpose = 'sign-in-flow' | 'refresh-token'

async function keyFor(secret: string, purpose: SealPurpose): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, [
    'deriveKey',
  ])
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: encoder.encode('kinmeet-auth-v1'),
      info: encoder.encode(purpose),
    },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

/** Encrypts and authenticates a JSON value: `v1.<iv and ciphertext>`. */
export async function seal(secret: string, purpose: SealPurpose, value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await keyFor(secret, purpose)
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: encoder.encode(purpose) },
      key,
      encoder.encode(JSON.stringify(value)),
    ),
  )
  const joined = new Uint8Array(iv.length + cipher.length)
  joined.set(iv)
  joined.set(cipher, iv.length)
  return `v1.${base64url(joined)}`
}

/** Opens a sealed value, or `null` if it is missing, altered or for another purpose. */
export async function unseal<T>(
  secret: string,
  purpose: SealPurpose,
  sealed: string | null | undefined,
): Promise<T | null> {
  if (!sealed?.startsWith('v1.')) return null
  try {
    const joined = fromBase64url(sealed.slice(3))
    if (joined.length < 13) return null
    const key = await keyFor(secret, purpose)
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: joined.slice(0, 12), additionalData: encoder.encode(purpose) },
      key,
      joined.slice(12),
    )
    return JSON.parse(new TextDecoder().decode(plain)) as T
  } catch {
    return null
  }
}
