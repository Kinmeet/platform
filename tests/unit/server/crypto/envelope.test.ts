import { describe, expect, it } from 'vitest'
import {
  dataKeyringFrom,
  dataKeyringFromEnv,
  importMasterKey,
  isSealed,
  needsResealing,
  open,
  openOptional,
  reseal,
  seal,
  sealOptional,
  sealedVersion,
  type Place,
} from '../../../../server/crypto/envelope'
import { blindIndex, normaliseAddress } from '../../../../server/crypto/blind-index'

// Plan 22.5 and ADR-0015. Made-up keys and text only.
const PLACE: Place = {
  table: 'forms_answers',
  id: '00000000-0000-4000-8000-000000000001',
  column: 'value',
}
const TEXT = '"Made-up answer about a picnic."'

function makeKey(version = 1): string {
  const raw = crypto.getRandomValues(new Uint8Array(32))
  return `v${version}.${btoa(String.fromCharCode(...raw))}`
}

async function ring(version = 1, previous?: number) {
  const r = await dataKeyringFrom(makeKey(version), previous ? makeKey(previous) : undefined)
  if (!r) throw new Error('test key refused')
  return r
}

describe('master keys', () => {
  it('accepts only a versioned 256-bit key', async () => {
    expect(await importMasterKey(undefined)).toBeNull()
    expect(await importMasterKey('')).toBeNull()
    expect(await importMasterKey(makeKey().slice(3))).toBeNull()
    expect(await importMasterKey(makeKey().replace(/^v1/, 'v0'))).toBeNull()
    expect(await importMasterKey(`v1.${btoa('made-up 16 bytes')}`)).toBeNull()
    expect((await importMasterKey(`${makeKey(4)}\n`))?.version).toBe(4)
  })

  it('imports keys as non-extractable and able only to wrap and unwrap', async () => {
    const key = await importMasterKey(makeKey())
    expect(key?.key.extractable).toBe(false)
    expect(key?.key.algorithm).toMatchObject({ name: 'AES-KW', length: 256 })
    expect([...(key?.key.usages ?? [])].sort()).toEqual(['unwrapKey', 'wrapKey'])
    await expect(crypto.subtle.exportKey('raw', key!.key)).rejects.toThrow()
  })

  it('refuses a previous key that is malformed or not older than the current one', async () => {
    expect(await dataKeyringFrom(makeKey(2), 'not a key')).toBeNull()
    expect(await dataKeyringFrom(makeKey(2), makeKey(2))).toBeNull()
    expect(await dataKeyringFrom(makeKey(2), makeKey(3))).toBeNull()
    expect((await dataKeyringFrom(makeKey(2), makeKey(1)))?.previous?.version).toBe(1)
    expect(await dataKeyringFrom(undefined, makeKey(1))).toBeNull()
  })

  it('reads the keys from the Worker bindings, or none when DATA_KEY is unset', async () => {
    expect(await dataKeyringFromEnv({})).toBeNull()
    expect(await dataKeyringFromEnv(undefined)).toBeNull()
    expect((await dataKeyringFromEnv({ DATA_KEY: makeKey(3) }))?.current.version).toBe(3)
  })
})

describe('known answers', () => {
  it('wraps with AES-KW as RFC 3394 section 4.6 says', async () => {
    const hex = (h: string) => Uint8Array.from(h.match(/../g)!.map((b) => parseInt(b, 16)))
    const kek = await crypto.subtle.importKey(
      'raw',
      hex('000102030405060708090A0B0C0D0E0F101112131415161718191A1B1C1D1E1F'),
      { name: 'AES-KW' },
      false,
      ['wrapKey'],
    )
    const data = await crypto.subtle.importKey(
      'raw',
      hex('00112233445566778899AABBCCDDEEFF000102030405060708090A0B0C0D0E0F'),
      { name: 'AES-GCM' },
      true,
      ['encrypt'],
    )
    const wrapped = new Uint8Array(
      await crypto.subtle.wrapKey('raw', data, kek, { name: 'AES-KW' }),
    )
    expect([...wrapped].map((b) => b.toString(16).padStart(2, '0')).join('')).toBe(
      '28c9f404c4b810f4cbccb35cfb87f8263f5786e2d80ed326cbc7f0e71a99f43bfb988b9b7a02dd21',
    )
  })

  it('opens a value sealed outside this code, so the format stays readable', async () => {
    // Master key 00 01 .. 1f, data key a0 .. bf, IV 10 .. 1b, made with Node's Web Crypto.
    const r = await dataKeyringFrom('v1.AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=', undefined)
    const sealed =
      'e1.v1.0p-jSLUG-3yN8K2XvSK5Sj7Fqcx0eH-ybrWP_J2ROHkByCtDcDhokQ.EBESExQVFhcYGRob.2dcRa_MyxZL7Fx9m_EGS2KdidvZ21aEeDshbw4JdBQ'
    expect(await open(r!, { table: 'test_table', id: 'row-1', column: 'value' }, sealed)).toBe(
      'Made-up answer.',
    )
  })
})

describe('sealing and opening', () => {
  it('round-trips, including empty and non-ASCII text', async () => {
    const r = await ring()
    for (const text of [TEXT, '', 'Croeso i’r cwrdd 🌳', 'x'.repeat(65_536)]) {
      const sealed = await seal(r, PLACE, text)
      expect(isSealed(sealed)).toBe(true)
      expect(sealed).not.toContain(text.slice(0, 8) || '\u0000')
      expect(await open(r, PLACE, sealed)).toBe(text)
    }
  })

  it('uses a fresh data key and IV every time', async () => {
    const r = await ring()
    const a = (await seal(r, PLACE, TEXT)).split('.')
    const b = (await seal(r, PLACE, TEXT)).split('.')
    expect(a[2]).not.toBe(b[2])
    expect(a[3]).not.toBe(b[3])
    expect(a[4]).not.toBe(b[4])
  })

  it('cannot be fooled by moving a separator between parts', async () => {
    const r = await ring()
    const sealed = await seal(r, { table: 'forms_answers', id: 'a:b', column: 'c' }, TEXT)
    await expect(
      open(r, { table: 'forms_answers', id: 'a', column: 'b:c' }, sealed),
    ).rejects.toThrow('envelope_open_failed')
    expect(await open(r, { table: 'forms_answers', id: 'a:b', column: 'c' }, sealed)).toBe(TEXT)
  })

  it('refuses a value moved to another table, row or column', async () => {
    const r = await ring()
    const sealed = await seal(r, PLACE, TEXT)
    for (const place of [
      { ...PLACE, table: 'forms_responses' },
      { ...PLACE, id: '00000000-0000-4000-8000-000000000002' },
      { ...PLACE, column: 'address' },
    ])
      await expect(open(r, place, sealed)).rejects.toThrow('envelope_open_failed')
  })

  it('refuses any changed part, and a relabelled key version', async () => {
    const r = await dataKeyringFrom(makeKey(2), makeKey(1))
    const sealed = await seal(r!, PLACE, TEXT)
    const parts = sealed.split('.')
    for (const i of [2, 3, 4]) {
      const changed = [...parts]
      const c = changed[i]!
      changed[i] = (c[0] === 'A' ? 'B' : 'A') + c.slice(1)
      await expect(open(r!, PLACE, changed.join('.'))).rejects.toThrow('envelope_open_failed')
    }
    const relabelled = ['e1', 'v1', ...parts.slice(2)].join('.')
    await expect(open(r!, PLACE, relabelled)).rejects.toThrow('envelope_open_failed')
  })

  it('refuses a value sealed with another master key', async () => {
    const sealed = await seal(await ring(1), PLACE, TEXT)
    await expect(open(await ring(1), PLACE, sealed)).rejects.toThrow('envelope_open_failed')
    await expect(open(await ring(2), PLACE, sealed)).rejects.toThrow('envelope_key_unknown')
  })

  it('refuses text that is not sealed, and a place that is not plain', async () => {
    const r = await ring()
    await expect(open(r, PLACE, TEXT)).rejects.toThrow('envelope_not_sealed')
    await expect(seal(r, { ...PLACE, table: 'a b' }, TEXT)).rejects.toThrow(
      'envelope_place_invalid',
    )
    await expect(seal(r, { ...PLACE, column: 'x'.repeat(257) }, TEXT)).rejects.toThrow(
      'envelope_place_invalid',
    )
    await expect(seal(r, { ...PLACE, id: '' }, TEXT)).rejects.toThrow('envelope_place_invalid')
  })

  it('keeps null as null', async () => {
    const r = await ring()
    expect(await sealOptional(r, PLACE, null)).toBeNull()
    expect(await openOptional(r, PLACE, null)).toBeNull()
    expect(await openOptional(r, PLACE, await sealOptional(r, PLACE, TEXT))).toBe(TEXT)
  })

  it('never takes a JSON answer or an email address for a sealed value', () => {
    for (const v of ['"e1.v1.x"', '["e1"]', '{"a":1}', '12', 'someone@example.com'])
      expect(isSealed(v)).toBe(false)
  })
})

describe('re-sealing', () => {
  it('seals values stored in clear, and those under the previous key, and leaves current ones', async () => {
    const old = await ring(1)
    const r = await dataKeyringFrom(makeKey(2), undefined)
    const rotating = { current: r!.current, previous: old.current }
    const underOld = await seal(old, PLACE, TEXT)
    const underNew = await seal(rotating, PLACE, TEXT)

    expect(needsResealing(rotating, TEXT)).toBe(true)
    expect(needsResealing(rotating, underOld)).toBe(true)
    expect(needsResealing(rotating, underNew)).toBe(false)

    const fromClear = await reseal(rotating, PLACE, TEXT)
    const fromOld = await reseal(rotating, PLACE, underOld)
    expect(sealedVersion(fromClear)).toBe(2)
    expect(sealedVersion(fromOld)).toBe(2)
    expect(await reseal(rotating, PLACE, underNew)).toBe(underNew)
    // Once the previous key is gone, everything re-sealed still opens.
    for (const v of [fromClear, fromOld]) expect(await open(r!, PLACE, v)).toBe(TEXT)
  })
})

describe('blind indexes', () => {
  const KEY = 'made-up blind index key, 32 chars or more'

  it('matches the same address however it was typed, and differs by purpose', async () => {
    const a = await blindIndex(KEY, 'respondent_address', normaliseAddress(' Test@Example.com '))
    const b = await blindIndex(KEY, 'respondent_address', normaliseAddress('test@example.com'))
    const c = await blindIndex(KEY, 'login_email', normaliseAddress('test@example.com'))
    expect(a).toBe(b)
    expect(a).not.toBe(c)
    expect(a).toMatch(/^[0-9a-f]{64}$/)
  })

  it('refuses without a key or with an unknown purpose', async () => {
    expect(() => blindIndex(undefined, 'login_email', 'x')).toThrow('blind_index_key_missing')
    expect(() => blindIndex('short', 'login_email', 'x')).toThrow('blind_index_key_missing')
    // @ts-expect-error: not a purpose
    expect(() => blindIndex(KEY, 'anything', 'x')).toThrow('blind_index_purpose_unknown')
  })
})
