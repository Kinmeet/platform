/**
 * Encryption for the interim safeguarding store (#36, #95; Nadia's
 * conditions 2 and 3).
 *
 * - AES-256-GCM through Web Crypto, nothing home-made.
 * - A random 96-bit IV for every record, never reused.
 * - Additional authenticated data binds the record id and the key version,
 *   so a row's ciphertext cannot be moved to another row or relabelled.
 * - Keys are imported as non-extractable.
 *
 * A key is a Worker secret in the form `v<version>.<base64 of 32 random
 * bytes>`, for example made with
 * `printf 'v1.%s' "$(openssl rand -base64 32)"`. The version travels with
 * the key, so a record always says which key it needs. During a rotation the
 * old key stays readable as the previous key
 * (docs/runbooks/rotate-safeguarding-key.md).
 *
 * Nothing here ever logs or throws anything from a record: errors carry a
 * code only.
 */

export interface SafeguardingKey {
  version: number
  key: CryptoKey
  /**
   * HMAC-SHA-256 key for item ids (#117, SRV-04), derived from the same secret with HKDF and its
   * own label, so it never touches the encryption key's use and needs no second secret.
   */
  idKey: CryptoKey
}

/** The key new records use, and optionally the one before it, during a rotation. */
export interface SafeguardingKeyring {
  current: SafeguardingKey
  previous?: SafeguardingKey
}

export interface EncryptedRecord {
  keyVersion: number
  iv: Uint8Array<ArrayBuffer>
  ciphertext: Uint8Array<ArrayBuffer>
}

const KEY_FORMAT = /^v([1-9]\d{0,5})\.([A-Za-z0-9+/]{43}=)$/
const IV_BYTES = 12

/** Reads a key secret, or `null` if it is missing or not in the expected form. */
export async function importSafeguardingKey(
  value: string | undefined,
): Promise<SafeguardingKey | null> {
  const match = KEY_FORMAT.exec(value?.trim() ?? '')
  if (!match) return null
  const raw = Uint8Array.from(atob(match[2]!), (char) => char.charCodeAt(0))
  if (raw.byteLength !== 32) return null
  const key = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ])
  // The id key comes out of HKDF with its own label. The AES key still uses the raw bytes, so the
  // records written so far stay readable; deriving both through HKDF would mean re-encrypting
  // them, which is left for the M2c move (Nadia, #264).
  const material = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey'])
  const idKey = await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(32),
      info: new TextEncoder().encode('kinmeet:safeguarding_items:id'),
    },
    material,
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    ['sign'],
  )
  return { version: Number(match[1]), key, idKey }
}

/**
 * The store's id for an item handed over from `source`, the table and id of the row it came from
 * such as `forms_responses:<id>` (#117, SRV-04, plan 09.4): an HMAC of it, so the audit log's
 * entries for the item can't be matched to that row's entries without the key. The same source always gives the same id under one key, so a retried
 * hand-over finds the copy it already made. `hi_` plus 43 base64url characters.
 */
export async function itemIdFor(key: SafeguardingKey, source: string): Promise<string> {
  const mac = await crypto.subtle.sign('HMAC', key.idKey, new TextEncoder().encode(source))
  const text = btoa(String.fromCharCode(...new Uint8Array(mac)))
  return `hi_${text.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')}`
}

/**
 * The keyring from the two secrets, or `null` if the current key is missing
 * or malformed. A malformed previous key also refuses, so a rotation never
 * goes ahead half set up.
 */
export async function keyringFrom(
  current: string | undefined,
  previous: string | undefined,
): Promise<SafeguardingKeyring | null> {
  const currentKey = await importSafeguardingKey(current)
  if (!currentKey) return null
  if (previous === undefined || previous === '') return { current: currentKey }
  const previousKey = await importSafeguardingKey(previous)
  if (!previousKey || previousKey.version >= currentKey.version) return null
  return { current: currentKey, previous: previousKey }
}

/**
 * Which table a sealed record belongs to. Bound into the additional data, so a note's ciphertext
 * can never be passed off as an item's, or the other way round.
 */
export type SealedTable = 'safeguarding_items' | 'safeguarding_notes'

function additionalData(
  id: string,
  keyVersion: number,
  table: SealedTable,
): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(`kinmeet:${table}:${id}:v${keyVersion}`)
}

export async function encryptRecord(
  keyring: SafeguardingKeyring,
  id: string,
  plaintext: string,
  table: SealedTable = 'safeguarding_items',
): Promise<EncryptedRecord> {
  const { version, key } = keyring.current
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: additionalData(id, version, table), tagLength: 128 },
    key,
    new TextEncoder().encode(plaintext),
  )
  return { keyVersion: version, iv, ciphertext: new Uint8Array(ciphertext) }
}

/**
 * Decrypts one record. Throws `safeguarding_key_unknown` if neither key has
 * its version, and `safeguarding_decrypt_failed` if the ciphertext, IV, id
 * or version have been changed.
 */
export async function decryptRecord(
  keyring: SafeguardingKeyring,
  id: string,
  record: EncryptedRecord,
  table: SealedTable = 'safeguarding_items',
): Promise<string> {
  const key = [keyring.current, keyring.previous].find((k) => k?.version === record.keyVersion)
  if (!key) throw new Error('safeguarding_key_unknown')
  let plaintext: ArrayBuffer
  try {
    plaintext = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: record.iv,
        additionalData: additionalData(id, record.keyVersion, table),
        tagLength: 128,
      },
      key.key,
      record.ciphertext,
    )
  } catch {
    throw new Error('safeguarding_decrypt_failed')
  }
  return new TextDecoder().decode(plaintext)
}
