import { describe, expect, it } from 'vitest'
import {
  blindIndex,
  blindIndexKeyUsable,
  normaliseAddress,
} from '../../../../server/crypto/blind-index'

// ADR-0015. Made-up key and addresses only.
const KEY = 'made-up blind index key, 32 chars or more'

describe('blind indexes', () => {
  it('gives the known answer: HMAC-SHA-256 of "blind:<purpose>:<value>"', async () => {
    // Made with Node's crypto.createHmac, outside this code.
    expect(await blindIndex(KEY, 'respondent_address', 'test@example.com')).toBe(
      'b08bc3c0a2692e77c749c9383a6e71b52a83c0db610aa14db41b9cfdb91b4c1a',
    )
  })

  it('matches the same address however it was typed, and differs by purpose', async () => {
    const a = await blindIndex(KEY, 'respondent_address', normaliseAddress(' Test@Example.com '))
    const b = await blindIndex(KEY, 'respondent_address', normaliseAddress('test@example.com'))
    const c = await blindIndex(KEY, 'login_email', normaliseAddress('test@example.com'))
    expect(a).toBe(b)
    expect(a).not.toBe(c)
    expect(a).toMatch(/^[0-9a-f]{64}$/)
  })

  it('matches an address written in either Unicode form', async () => {
    const composed = 'zoë@example.org'
    const decomposed = 'zoë@example.org'
    expect(composed).not.toBe(decomposed)
    expect(await blindIndex(KEY, 'respondent_address', normaliseAddress(composed))).toBe(
      await blindIndex(KEY, 'respondent_address', normaliseAddress(decomposed)),
    )
  })

  it('refuses without a key of at least 32 bytes, or with an unknown purpose', () => {
    expect(blindIndexKeyUsable(undefined)).toBe(false)
    expect(blindIndexKeyUsable('x'.repeat(31))).toBe(false)
    expect(blindIndexKeyUsable('é'.repeat(16))).toBe(true)
    expect(() => blindIndex(undefined, 'login_email', 'x')).toThrow('blind_index_key_missing')
    expect(() => blindIndex('short', 'login_email', 'x')).toThrow('blind_index_key_missing')
    // @ts-expect-error: not a purpose
    expect(() => blindIndex(KEY, 'anything', 'x')).toThrow('blind_index_purpose_unknown')
  })
})
