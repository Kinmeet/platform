/**
 * A made-up passkey for tests: an ES256 key pair on Web Crypto that answers
 * WebAuthn enrolment and sign-in the way a real authenticator would (with
 * "none" attestation), so the server's checks run against real signatures.
 */
import { isoCBOR } from '@simplewebauthn/server/helpers'
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/server'
import { base64url, fromBase64url } from '../../../server/utils/auth/crypto'

const encoder = new TextEncoder()

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

function uint32(value: number): Uint8Array {
  return new Uint8Array([
    (value >>> 24) & 255,
    (value >>> 16) & 255,
    (value >>> 8) & 255,
    value & 255,
  ])
}

/** Raw r||s (from Web Crypto) to the DER form WebAuthn signatures use. */
function derSignature(raw: Uint8Array): Uint8Array {
  const integer = (bytes: Uint8Array) => {
    let start = 0
    while (start < bytes.length - 1 && bytes[start] === 0) start++
    let value = bytes.slice(start)
    if (value[0]! & 0x80) value = concat(new Uint8Array([0]), value)
    return concat(new Uint8Array([0x02, value.length]), value)
  }
  const body = concat(integer(raw.slice(0, 32)), integer(raw.slice(32)))
  return concat(new Uint8Array([0x30, body.length]), body)
}

// User present, user verified, and (for enrolment) attested credential data.
const UP_UV = 0x05
const UP = 0x01
const UP_UV_AT = 0x45

export interface SoftAuthenticatorOptions {
  origin: string
  rpID: string
  /** Leave the user-verified flag off, to test that it is required. */
  skipUserVerification?: boolean
}

export class SoftAuthenticator {
  readonly credentialId = base64url(crypto.getRandomValues(new Uint8Array(32)))
  counter = 0
  private keys!: CryptoKeyPair
  private userHandle = ''

  constructor(private readonly options: SoftAuthenticatorOptions) {}

  private async clientData(type: string, challenge: string, origin = this.options.origin) {
    return encoder.encode(JSON.stringify({ type, challenge, origin, crossOrigin: false }))
  }

  private async rpIdHash(rpID = this.options.rpID) {
    return sha256(encoder.encode(rpID))
  }

  async register(
    options: PublicKeyCredentialCreationOptionsJSON,
    overrides: { origin?: string; rpID?: string } = {},
  ): Promise<RegistrationResponseJSON> {
    this.keys = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
      'sign',
      'verify',
    ])) as CryptoKeyPair
    this.userHandle = options.user.id
    const jwk = (await crypto.subtle.exportKey('jwk', this.keys.publicKey)) as JsonWebKey
    const b64 = fromBase64url
    const cose = isoCBOR.encode(
      new Map<number, number | Uint8Array>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, b64(jwk.x!)],
        [-3, b64(jwk.y!)],
      ]),
    )
    const idBytes = b64(this.credentialId)
    const authData = concat(
      await this.rpIdHash(overrides.rpID),
      new Uint8Array([this.options.skipUserVerification ? 0x41 : UP_UV_AT]),
      uint32(this.counter),
      new Uint8Array(16),
      new Uint8Array([idBytes.length >> 8, idBytes.length & 255]),
      idBytes,
      cose,
    )
    const attestationObject = isoCBOR.encode(
      new Map<string, string | Uint8Array | Map<string, never>>([
        ['fmt', 'none'],
        ['attStmt', new Map()],
        ['authData', authData],
      ]),
    )
    const clientDataJSON = await this.clientData(
      'webauthn.create',
      options.challenge,
      overrides.origin,
    )
    return {
      id: this.credentialId,
      rawId: this.credentialId,
      type: 'public-key',
      clientExtensionResults: {},
      response: {
        clientDataJSON: base64url(clientDataJSON),
        attestationObject: base64url(attestationObject),
        transports: ['internal'],
      },
    }
  }

  async signIn(
    options: PublicKeyCredentialRequestOptionsJSON,
    overrides: {
      origin?: string
      rpID?: string
      userHandle?: string
      counter?: number
      /** Leave the user-verified flag off for this sign-in only. */
      skipUserVerification?: boolean
    } = {},
  ): Promise<AuthenticationResponseJSON> {
    this.counter = overrides.counter ?? this.counter + 1
    const skipUv = overrides.skipUserVerification ?? this.options.skipUserVerification
    const authData = concat(
      await this.rpIdHash(overrides.rpID),
      new Uint8Array([skipUv ? UP : UP_UV]),
      uint32(this.counter),
    )
    const clientDataJSON = await this.clientData(
      'webauthn.get',
      options.challenge,
      overrides.origin,
    )
    const signed = concat(authData, await sha256(clientDataJSON))
    const raw = new Uint8Array(
      await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, this.keys.privateKey, signed),
    )
    return {
      id: this.credentialId,
      rawId: this.credentialId,
      type: 'public-key',
      clientExtensionResults: {},
      response: {
        clientDataJSON: base64url(clientDataJSON),
        authenticatorData: base64url(authData),
        signature: base64url(derSignature(raw)),
        userHandle: overrides.userHandle ?? this.userHandle,
      },
    }
  }
}
