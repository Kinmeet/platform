/**
 * Standard-tier encryption at rest (plan 22.1 and 22.5, D-43, D-44; ADR-0015).
 *
 * Envelope encryption in the Worker, with Web Crypto only:
 *
 * - Every sealed value gets its own random 256-bit data key and a random 96-bit IV, so no key and
 *   IV pair is ever used twice.
 * - The value is encrypted with AES-256-GCM. The additional authenticated data is the JSON array
 *   `[table, row id, column, master key version]`, so a sealed value cannot be moved to another
 *   row or column, or relabelled with another key version, without failing to open. JSON keeps
 *   one part from running into the next.
 * - The data key is wrapped with AES-KW (RFC 3394) by the current master key, a Worker secret.
 *   Master keys are imported as non-extractable and can only wrap and unwrap.
 *
 * A master key is the Worker secret `DATA_KEY`, in the form `v<version>.<base64 of 32 random
 * bytes>`, made with `printf 'v1.%s' "$(openssl rand -base64 32)"`. It is the same form as the
 * safeguarding key, and the keyring refuses the same bytes. During a rotation the old key stays
 * readable as `DATA_KEY_PREVIOUS` until every value has been sealed again with the new one.
 *
 * A sealed value is text, so it fits the TEXT columns it replaces:
 *
 *     e1.v<key version>.<wrapped data key>.<iv>.<ciphertext and tag>
 *
 * with each part in canonical, unpadded base64url. `e1` is the format, so a later format can be
 * told apart. Anything that is not exactly this is refused, never guessed at.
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
// The wrapped key is 40 bytes (54 characters) and the IV 12 (16); the ciphertext is at least
// the 16-byte tag (22 characters).
const SEALED_FORMAT =
  /^e1\.v([1-9]\d{0,5})\.([A-Za-z0-9_-]{54})\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22,})$/
// Any printable text up to 256 characters: field ids such as `name:other` are allowed, because
// the additional data is JSON and so cannot be confused between parts.
const PLACE_PART = /^[\x21-\x7e]{1,256}$/
const IV_BYTES = 12
const WRAPPED_BYTES = 40
const TAG_BYTES = 16

function keyBytes(value: string | undefined): { version: number; base64: string } | null {
  const match = KEY_FORMAT.exec(value?.trim() ?? '')
  return match ? { version: Number(match[1]), base64: match[2]! } : null
}

/** Reads a master key secret, or `null` if it is missing or not in the expected form. */
export async function importMasterKey(value: string | undefined): Promise<MasterKey | null> {
  const parsed = keyBytes(value)
  if (!parsed) return null
  const raw = Uint8Array.from(atob(parsed.base64), (char) => char.charCodeAt(0))
  if (raw.byteLength !== 32) return null
  const key = await crypto.subtle.importKey('raw', raw, { name: 'AES-KW' }, false, [
    'wrapKey',
    'unwrapKey',
  ])
  return { version: parsed.version, key }
}

/**
 * The keyring from the two secrets, or `null` if the current key is missing or malformed. A
 * malformed previous key, or one not older than the current key, also refuses, so a rotation
 * never goes ahead half set up. So does a key whose bytes repeat the other one, or any of
 * `others` (the safeguarding keys): one secret never does two jobs.
 */
export async function dataKeyringFrom(
  current: string | undefined,
  previous: string | undefined,
  others: (string | undefined)[] = [],
): Promise<DataKeyring | null> {
  const currentKey = await importMasterKey(current)
  if (!currentKey) return null
  const used = others.map((o) => keyBytes(o)?.base64).filter(Boolean)
  const currentBytes = keyBytes(current)!.base64
  if (used.includes(currentBytes)) return null
  if (previous === undefined || previous === '') return { current: currentKey }
  const previousKey = await importMasterKey(previous)
  if (!previousKey || previousKey.version >= currentKey.version) return null
  const previousBytes = keyBytes(previous)!.base64
  if (previousBytes === currentBytes || used.includes(previousBytes)) return null
  return { current: currentKey, previous: previousKey }
}

/** The keyring from a Worker's bindings, or `null` when `DATA_KEY` is not set up. */
export function dataKeyringFromEnv(env: unknown): Promise<DataKeyring | null> {
  const e = (env ?? {}) as Record<string, string | undefined>
  return dataKeyringFrom(e.DATA_KEY, e.DATA_KEY_PREVIOUS, [
    e.SAFEGUARDING_KEY,
    e.SAFEGUARDING_KEY_PREVIOUS,
  ])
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

/** Decodes canonical unpadded base64url only: any other spelling of the same bytes throws. */
function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const padded =
    text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4)
  const bytes = Uint8Array.from(atob(padded), (char) => char.charCodeAt(0))
  if (toBase64Url(bytes) !== text) throw new Error('not canonical')
  return bytes
}

/** Whether a stored value has the sealed shape. It may still fail to open. */
export function isSealed(value: unknown): value is string {
  return typeof value === 'string' && SEALED_FORMAT.test(value)
}

/** The master key version a sealed value names, or `null` if it does not have the sealed shape. */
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
 * value without the sealed shape, `envelope_key_unknown` when neither master key has its version,
 * and `envelope_open_failed` for anything else: a changed or cut-off part, a non-canonical
 * encoding, or the wrong place.
 */
export async function open(ring: DataKeyring, place: Place, sealed: string): Promise<string> {
  checkPlace(place)
  const match = SEALED_FORMAT.exec(sealed)
  if (!match) throw new Error('envelope_not_sealed')
  const version = Number(match[1])
  const master = [ring.current, ring.previous].find((k) => k?.version === version)
  if (!master) throw new Error('envelope_key_unknown')
  try {
    // The format has matched, so groups 2 to 4 are there.
    const wrapped = fromBase64Url(match[2]!)
    const iv = fromBase64Url(match[3]!)
    const ciphertext = fromBase64Url(match[4]!)
    if (
      wrapped.byteLength !== WRAPPED_BYTES ||
      iv.byteLength !== IV_BYTES ||
      ciphertext.byteLength < TAG_BYTES
    )
      throw new Error('wrong length')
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
    return new TextDecoder('utf-8', { fatal: true }).decode(plaintext)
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
 * A key rotation for one sealed value: opens it (which must succeed, with either key) and seals
 * it again with the current key, or returns it unchanged if the current key already sealed it.
 * It only ever takes sealed values: data stored in clear is sealed with `seal`, by a caller that
 * knows it is in clear, never by guessing from its shape.
 */
export async function rotate(ring: DataKeyring, place: Place, sealed: string): Promise<string> {
  const plaintext = await open(ring, place, sealed)
  if (sealedVersion(sealed) === ring.current.version) return sealed
  return seal(ring, place, plaintext)
}
