import { hmacHex } from '../utils/forms/hmac'

/**
 * Blind indexes for sealed values that must still be looked up (plan 22.4, ADR-0015): a keyed
 * HMAC-SHA-256 stored beside the sealed value, so a lookup, a duplicate check or a rights request
 * finds the row without opening every row.
 *
 * The key is the Worker secret `BLIND_INDEX_KEY`, different from every other secret. Each purpose
 * is a prefix, so the same value gives unrelated indexes in different places and one index cannot
 * be matched against another. Add a purpose here, with the column it fills, when a table needs one.
 *
 * Callers pass the value as it should match: `normaliseAddress` for email addresses. An index is
 * still a fingerprint of the value: anyone with the key can test a guess, so the key is handled
 * like `DATA_KEY`.
 */
export const BLIND_INDEX_PURPOSES = ['login_email', 'respondent_address'] as const
export type BlindIndexPurpose = (typeof BLIND_INDEX_PURPOSES)[number]

/** An email address as it is matched: trimmed and lower-cased. */
export function normaliseAddress(address: string): string {
  return address.trim().toLowerCase()
}

/** The blind index of a value for one purpose, as lower-case hex. Throws if the key is missing. */
export function blindIndex(
  key: string | undefined,
  purpose: BlindIndexPurpose,
  value: string,
): Promise<string> {
  if (!BLIND_INDEX_PURPOSES.includes(purpose)) throw new Error('blind_index_purpose_unknown')
  if (!key || key.length < 32) throw new Error('blind_index_key_missing')
  return hmacHex(key, `blind:${purpose}:${value}`)
}
