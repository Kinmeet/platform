import { describe, expect, it } from 'vitest'
import {
  dataKeyringFrom,
  dataKeyringFromEnv,
  importMasterKey,
  isSealed,
  open,
  openOptional,
  rotate,
  seal,
  sealOptional,
  sealedVersion,
  type Place,
} from '../../../../server/crypto/envelope'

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
      if (text.length > 8) expect(sealed).not.toContain(text.slice(1, -1))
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

describe('strict parsing', () => {
  it('binds the key version itself, not only the key: the same bytes under another label fail', async () => {
    const raw = crypto.getRandomValues(new Uint8Array(32))
    const bytes = btoa(String.fromCharCode(...raw))
    const asV1 = await dataKeyringFrom(`v1.${bytes}`, undefined)
    const asV2 = await dataKeyringFrom(`v2.${bytes}`, undefined)
    const sealed = await seal(asV1!, PLACE, TEXT)
    expect(await open(asV1!, PLACE, sealed)).toBe(TEXT)
    await expect(open(asV2!, PLACE, sealed.replace('.v1.', '.v2.'))).rejects.toThrow(
      'envelope_open_failed',
    )
  })

  it('refuses a changed tag, a cut-off ciphertext and a part of the wrong length', async () => {
    const r = await ring()
    const sealed = await seal(r, PLACE, TEXT)
    const last = sealed.at(-1) === 'A' ? 'B' : 'A'
    await expect(open(r, PLACE, sealed.slice(0, -1) + last)).rejects.toThrow('envelope_open_failed')
    await expect(open(r, PLACE, sealed.slice(0, -3))).rejects.toThrow('envelope_open_failed')
    // A last part one character over a whole number of bytes is not base64url at all.
    await expect(open(r, PLACE, `${sealed}A`)).rejects.toThrow('envelope_open_failed')
  })

  it('refuses a non-canonical spelling of the same bytes', async () => {
    const r = await ring()
    const sealed = await seal(r, PLACE, TEXT)
    const parts = sealed.split('.')
    // The IV is 12 bytes, so 16 characters with no spare bits; the wrapped key is 40 bytes in 54
    // characters, so its last character carries 2 spare bits that must be zero.
    const wrapped = parts[2]!
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
    const lastIndex = alphabet.indexOf(wrapped.at(-1)!)
    const spare = alphabet[lastIndex ^ 1]!
    parts[2] = wrapped.slice(0, -1) + spare
    await expect(open(r, PLACE, parts.join('.'))).rejects.toThrow('envelope_open_failed')
  })
})

describe('key separation', () => {
  it('refuses a data key that repeats the safeguarding key, or a previous key with the same bytes', async () => {
    const key = makeKey(1)
    expect(await dataKeyringFromEnv({ DATA_KEY: key, SAFEGUARDING_KEY: key })).toBeNull()
    expect(
      await dataKeyringFromEnv({ DATA_KEY: key.replace(/^v1/, 'v3'), SAFEGUARDING_KEY: key }),
    ).toBeNull()
    expect(
      await dataKeyringFromEnv({
        DATA_KEY: makeKey(2),
        DATA_KEY_PREVIOUS: key,
        SAFEGUARDING_KEY_PREVIOUS: key,
      }),
    ).toBeNull()
    expect(await dataKeyringFrom(key.replace(/^v1/, 'v2'), key)).toBeNull()
    expect(await dataKeyringFromEnv({ DATA_KEY: key, SAFEGUARDING_KEY: makeKey(1) })).not.toBeNull()
  })

  it('refuses a previous key that is only spaces, so a rotation is never half set up', async () => {
    expect(await dataKeyringFrom(makeKey(2), '   ')).toBeNull()
  })
})

describe('rotation', () => {
  it('seals again with the current key what the previous key sealed, and leaves current ones', async () => {
    const old = await ring(1)
    const next = await dataKeyringFrom(makeKey(2), undefined)
    const rotating = { current: next!.current, previous: old.current }
    const underOld = await seal(old, PLACE, TEXT)
    const underNew = await seal(rotating, PLACE, TEXT)

    const rotated = await rotate(rotating, PLACE, underOld)
    expect(sealedVersion(rotated)).toBe(2)
    expect(await rotate(rotating, PLACE, underNew)).toBe(underNew)
    // Once the previous key is gone, what was rotated still opens.
    expect(await open(next!, PLACE, rotated)).toBe(TEXT)
  })

  it('never seals text it cannot open: clear text, a cut-off value or a later format', async () => {
    const r = await ring()
    const sealed = await seal(r, PLACE, TEXT)
    await expect(rotate(r, PLACE, TEXT)).rejects.toThrow('envelope_not_sealed')
    await expect(rotate(r, PLACE, sealed.slice(0, -4))).rejects.toThrow('envelope_open_failed')
    await expect(rotate(r, PLACE, sealed.replace(/^e1/, 'e2'))).rejects.toThrow(
      'envelope_not_sealed',
    )
  })

  it('refuses text that has the sealed shape but was never sealed', async () => {
    const r = await ring()
    const lookalike = `e1.v1.${'A'.repeat(54)}.${'A'.repeat(16)}.${'A'.repeat(22)}`
    expect(isSealed(lookalike)).toBe(true)
    await expect(rotate(r, PLACE, lookalike)).rejects.toThrow('envelope_open_failed')
  })
})
