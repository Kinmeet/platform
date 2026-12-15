import { purposeHmac } from '../utils/forms/hmac'

/**
 * Blind indexes for sealed values that must still be looked up (plan 22.4, ADR-0015): a keyed
 * HMAC-SHA-256 stored beside the sealed value, so a lookup, a duplicate check or a rights request
 * finds the row without opening every row.
 *
 * The key is the Worker secret `BLIND_INDEX_KEY`, at least 32 bytes and different from every
 * other secret. Each purpose is part of what is hashed, so the same value gives unrelated indexes
 * in different places. Add a purpose here, with the column it fills, when a table needs one.
 *
 * An index is pseudonymised personal data: anyone with the key can test a guess, and anyone who
 * can read the table can tell that two rows with the same index belong to the same person. It is
 * deleted with its row and never exported or logged. The key has no version: rotating it means
 * one job that opens every sealed value with an index and writes the new index (ADR-0015).
 *
 * Callers pass the value as it should match: `normaliseAddress` for email addresses.
 */
export const BLIND_INDEX_PURPOSES = ['login_email', 'respondent_address'] as const
export type BlindIndexPurpose = (typeof BLIND_INDEX_PURPOSES)[number]

/** An email address as it is matched: one Unicode form (NFC), trimmed and lower-cased. */
export function normaliseAddress(address: string): string {
  return address.normalize('NFC').trim().toLowerCase()
}

/** Whether a blind index key is long enough to use: at least 32 bytes. */
export function blindIndexKeyUsable(key: string | undefined): key is string {
  return !!key && new TextEncoder().encode(key).byteLength >= 32
}

/** The blind index of a value for one purpose, as lower-case hex. Throws if the key is missing. */
export function blindIndex(
  key: string | undefined,
  purpose: BlindIndexPurpose,
  value: string,
): Promise<string> {
  if (!BLIND_INDEX_PURPOSES.includes(purpose)) throw new Error('blind_index_purpose_unknown')
  if (!blindIndexKeyUsable(key)) throw new Error('blind_index_key_missing')
  return purposeHmac('blind', key, `${purpose}:${value}`)
}
