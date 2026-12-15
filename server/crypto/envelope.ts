/**
 * Standard-tier encryption at rest (plan 22.1 and 22.5, D-43, D-44; ADR-0015).
 *
 * Envelope encryption in the Worker, with Web Crypto only:
 *
 * - Every sealed value gets its own random 256-bit data key and a random 96-bit IV, so no key and
 *   IV pair is ever used twice.
 * - The value is encrypted with AES-256-GCM. The additional authenticated data names the table,
 *   the row id, the column and the master key version (as a JSON array, so no part can run into
 *   the next), so a sealed value cannot be moved to
 *   another row or column, or relabelled with another key version, without failing to open.
 * - The data key is wrapped with AES-KW (RFC 3394) by the current master key, a Worker secret.
 *   Master keys are imported as non-extractable and can only wrap and unwrap.
 *
 * A master key is the Worker secret `DATA_KEY`, in the form `v<version>.<base64 of 32 random
 * bytes>`, made with `printf 'v1.%s' "$(openssl rand -base64 32)"`, the same form as the
 * safeguarding key but never the same value. During a rotation the old key stays readable as
 * `DATA_KEY_PREVIOUS` until every value has been sealed again with the new one.
 *
 * A sealed value is text, so it fits the TEXT columns it replaces:
 *
 *     e1.v<key version>.<wrapped data key>.<iv>.<ciphertext and tag>
 *
 * with each part in unpadded base64url. `e1` is the format, so a later format can be told apart.
 *
 * This module never logs, and its errors carry a code only, never a value.
 */

export interface MasterKey {
  version: number
  key: CryptoKey
}

/** The master key new values use, and optionally the one before it, during a rotation. */
export interface DataKeyring {
  current: MasterKey
  previous?: MasterKey
}

/** Where a sealed value lives. All three are bound into the ciphertext. */
export interface Place {
  table: string
  id: string
  column: string
}

const KEY_FORMAT = /^v([1-9]\d{0,5})\.([A-Za-z0-9+/]{43}=)$/
const SEALED_FORMAT =
  /^e1\.v([1-9]\d{0,5})\.([A-Za-z0-9_-]{54})\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22,})$/
// Any printable text up to 256 characters: field ids such as `name:other` are allowed, because
// the additional data is JSON and so cannot be confused between parts.
const PLACE_PART = /^[\x21-\x7e]{1,256}$/
const IV_BYTES = 12
const DATA_KEY_BYTES = 32

/** Reads a master key secret, or `null` if it is missing or not in the expected form. */
export async function importMasterKey(value: string | undefined): Promise<MasterKey | null> {
  const match = KEY_FORMAT.exec(value?.trim() ?? '')
  if (!match) return null
  const raw = Uint8Array.from(atob(match[2]!), (char) => char.charCodeAt(0))
  if (raw.byteLength !== 32) return null
  const key = await crypto.subtle.importKey('raw', raw, { name: 'AES-KW' }, false, [
    'wrapKey',
    'unwrapKey',
  ])
  return { version: Number(match[1]), key }
}

/**
 * The keyring from the two secrets, or `null` if the current key is missing or malformed. A
 * malformed previous key, or one not older than the current key, also refuses, so a rotation
 * never goes ahead half set up.
 */
export async function dataKeyringFrom(
  current: string | undefined,
  previous: string | undefined,
): Promise<DataKeyring | null> {
  const currentKey = await importMasterKey(current)
  if (!currentKey) return null
  if (previous === undefined || previous === '') return { current: currentKey }
  const previousKey = await importMasterKey(previous)
  if (!previousKey || previousKey.version >= currentKey.version) return null
  return { current: currentKey, previous: previousKey }
}

/** The keyring from a Worker's bindings, or `null` when `DATA_KEY` is not set up. */
export function dataKeyringFromEnv(env: unknown): Promise<DataKeyring | null> {
  const { DATA_KEY, DATA_KEY_PREVIOUS } = (env ?? {}) as {
    DATA_KEY?: string
    DATA_KEY_PREVIOUS?: string
  }
  return dataKeyringFrom(DATA_KEY, DATA_KEY_PREVIOUS)
}

function checkPlace({ table, id, column }: Place): void {
  if (!PLACE_PART.test(table) || !PLACE_PART.test(id) || !PLACE_PART.test(column))
    throw new Error('envelope_place_invalid')
}

function additionalData({ table, id, column }: Place, version: number): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(`kinmeet:${JSON.stringify([table, id, column, version])}`)
}

function toBase64Url(bytes: Uint8Array): string {
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const padded =
    text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4)
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0))
}

/** Whether a stored value is in the sealed format (it may still fail to open). */
export function isSealed(value: unknown): value is string {
  return typeof value === 'string' && SEALED_FORMAT.test(value)
}

/** The master key version a sealed value needs, or `null` if it is not sealed. */
export function sealedVersion(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const match = SEALED_FORMAT.exec(value)
  return match ? Number(match[1]) : null
}

/** Encrypts one value for one place with a fresh data key, wrapped by the current master key. */
export async function seal(ring: DataKeyring, place: Place, plaintext: string): Promise<string> {
  checkPlace(place)
  const { version, key: master } = ring.current
  const dataKey = (await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
  ])) as CryptoKey
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: additionalData(place, version), tagLength: 128 },
    dataKey,
    new TextEncoder().encode(plaintext),
  )
  const wrapped = await crypto.subtle.wrapKey('raw', dataKey, master, { name: 'AES-KW' })
  return [
    'e1',
    `v${version}`,
    toBase64Url(new Uint8Array(wrapped)),
    toBase64Url(iv),
    toBase64Url(new Uint8Array(ciphertext)),
  ].join('.')
}

/**
 * Decrypts one sealed value for the place it was sealed for. Throws `envelope_not_sealed` for a
 * value not in the format, `envelope_key_unknown` when neither master key has its version, and
 * `envelope_open_failed` if anything in it, or the place, has been changed.
 */
export async function open(ring: DataKeyring, place: Place, sealed: string): Promise<string> {
  checkPlace(place)
  const match = SEALED_FORMAT.exec(sealed)
  if (!match) throw new Error('envelope_not_sealed')
  const version = Number(match[1])
  const master = [ring.current, ring.previous].find((k) => k?.version === version)
  if (!master) throw new Error('envelope_key_unknown')
  const wrapped = fromBase64Url(match[2]!)
  const iv = fromBase64Url(match[3]!)
  const ciphertext = fromBase64Url(match[4]!)
  if (wrapped.byteLength !== DATA_KEY_BYTES + 8 || iv.byteLength !== IV_BYTES)
    throw new Error('envelope_open_failed')
  try {
    const dataKey = await crypto.subtle.unwrapKey(
      'raw',
      wrapped,
      master.key,
      { name: 'AES-KW' },
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt'],
    )
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: additionalData(place, version), tagLength: 128 },
      dataKey,
      ciphertext,
    )
    return new TextDecoder().decode(plaintext)
  } catch {
    throw new Error('envelope_open_failed')
  }
}

/** Seals a value that may be absent: `null` stays `null`, so optional columns keep their meaning. */
export async function sealOptional(
  ring: DataKeyring,
  place: Place,
  plaintext: string | null,
): Promise<string | null> {
  return plaintext === null ? null : seal(ring, place, plaintext)
}

/** Opens a value that may be absent. */
export async function openOptional(
  ring: DataKeyring,
  place: Place,
  sealed: string | null,
): Promise<string | null> {
  return sealed === null ? null : open(ring, place, sealed)
}

/**
 * Whether a stored value should be sealed again: it is in clear (stored before its column was
 * encrypted), or sealed with a master key older than the current one. The re-sealing job uses
 * this to finish a migration or a rotation.
 */
export function needsResealing(ring: DataKeyring, stored: string): boolean {
  const version = sealedVersion(stored)
  return version === null || version !== ring.current.version
}

/**
 * Seals a stored value again with the current master key: one in clear, or one sealed with the
 * previous key. A value already sealed with the current key is returned as it is.
 */
export async function reseal(ring: DataKeyring, place: Place, stored: string): Promise<string> {
  if (!needsResealing(ring, stored)) return stored
  const plaintext = isSealed(stored) ? await open(ring, place, stored) : stored
  return seal(ring, place, plaintext)
}
