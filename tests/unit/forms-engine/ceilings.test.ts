// The engine's length ceilings on email, web address and postal address answers (#265). Each is
// counted before any pattern runs, so a very long value is refused on its length and never
// reaches a regular expression.
import { describe, expect, it } from 'vitest'
import { evaluate } from '../../../shared/forms/engine'
import type { Answers, Definition, Issue, Question } from '../../../shared/forms/engine'
import { LENGTH_MAX } from '../../../shared/forms/engine/validation'

const today = '2026-11-17'
const q = (id: string, type: Question['type']): Question => ({
  kind: 'question',
  id,
  key: id,
  type,
  label: id,
  dataClass: 'internal',
})
const form = (question: Question): Definition => ({
  format: 1,
  pages: [{ id: 'p', title: 'Page', items: [question] }],
})
const issues = (question: Question, value: unknown): Issue[] | undefined =>
  evaluate(form(question), { [question.id]: value as never } as Answers, { today }).issues[
    question.id
  ]

/** A made-up address of exactly `length` characters that the email pattern accepts. */
const emailOf = (length: number) => `${'a'.repeat(length - '@example.com'.length)}@example.com`
/** The value from the security review that makes the email pattern backtrack, `length` long. */
const crafted = (length: number) =>
  `a@${'a.'.repeat(Math.ceil(length / 2))}`.slice(0, length - 1) + '@'
const sample = { line1: '1 Sample Street', town: 'Testville', postcode: 'ZZ99 9ZZ' }

describe('length ceilings on typed answers', () => {
  it('sets the ceilings the issue asks for', () => {
    expect(LENGTH_MAX.email).toBe(254)
    expect(LENGTH_MAX.url).toBe(2048)
    expect(LENGTH_MAX.address).toEqual({
      line1: 200,
      line2: 200,
      town: 200,
      county: 200,
      postcode: 16,
      country: 200,
    })
  })

  it('takes an email address at the ceiling and refuses one over it on its length', () => {
    expect(emailOf(254)).toHaveLength(254)
    expect(issues(q('a', 'email'), emailOf(254))).toBeUndefined()
    expect(issues(q('a', 'email'), emailOf(255))).toEqual([
      { rule: 'maxLength', params: { max: 254 } },
    ])
  })

  it('counts an email address before trimming, so spaces cannot get round the ceiling', () => {
    expect(issues(q('a', 'email'), ` ${emailOf(254)}`)).toEqual([
      { rule: 'maxLength', params: { max: 254 } },
    ])
  })

  it('refuses the crafted email on its length, not its pattern, and quickly', () => {
    // Just over the ceiling: a pattern check would say "type"; the length rule says "maxLength".
    expect(issues(q('a', 'email'), crafted(255))).toEqual([
      { rule: 'maxLength', params: { max: 254 } },
    ])
    // At the ceiling it does reach the pattern, which refuses it as the wrong kind.
    expect(issues(q('a', 'email'), crafted(254))).toEqual([{ rule: 'type' }])
    // At 64 KB the pattern took close to a second before the ceiling. A generous bound, so a
    // slow test machine does not make this flaky; refused on length it takes well under 1 ms.
    const value = crafted(65_536)
    expect(value).toHaveLength(65_536)
    const started = performance.now()
    const found = issues(q('a', 'email'), value)
    const took = performance.now() - started
    expect(found).toEqual([{ rule: 'maxLength', params: { max: 254 } }])
    expect(took).toBeLessThan(100)
  })

  it('takes a web address at the ceiling and refuses one over it on its length', () => {
    const base = 'https://example.com/'
    const at = base + 'a'.repeat(2048 - base.length)
    expect(at).toHaveLength(2048)
    expect(issues(q('a', 'url'), at)).toBeUndefined()
    expect(issues(q('a', 'url'), `${at}a`)).toEqual([{ rule: 'maxLength', params: { max: 2048 } }])
    // Over the ceiling, even a value that is not a web address at all is told its length first.
    expect(issues(q('a', 'url'), 'x'.repeat(2049))).toEqual([
      { rule: 'maxLength', params: { max: 2048 } },
    ])
  })

  it('counts a web address and an address part before trimming too', () => {
    const base = 'https://example.com/'
    const at = base + 'a'.repeat(2048 - base.length)
    expect(issues(q('a', 'url'), ` ${at}`)).toEqual([{ rule: 'maxLength', params: { max: 2048 } }])
    expect(issues(q('a', 'address'), { ...sample, line1: `${'x'.repeat(200)} ` })).toEqual([
      { rule: 'maxLength', params: { max: 200, part: 'line1' } },
    ])
  })

  it('checks each part of an address against its own ceiling, and names the part', () => {
    for (const [part, max] of Object.entries(LENGTH_MAX.address)) {
      const at = { ...sample, [part]: 'x'.repeat(max) }
      const over = { ...sample, [part]: 'x'.repeat(max + 1) }
      expect(issues(q('a', 'address'), at), `${part} at ${max}`).toBeUndefined()
      expect(issues(q('a', 'address'), over), `${part} at ${max + 1}`).toEqual([
        { rule: 'maxLength', params: { max, part } },
      ])
    }
  })

  it('still refuses an address with a required part missing as the wrong kind', () => {
    expect(issues(q('a', 'address'), { ...sample, town: '', line2: 'x'.repeat(201) })).toEqual([
      { rule: 'type' },
    ])
  })

  it('refuses a present part that is not text, so it cannot skip its ceiling', () => {
    expect(issues(q('a', 'address'), { ...sample, line2: ['x'.repeat(60000)] })).toEqual([
      { rule: 'type' },
    ])
    expect(issues(q('a', 'address'), { ...sample, county: 42 })).toEqual([{ rule: 'type' }])
  })

  it('refuses a key that is not an address part, so nothing unchecked is stored', () => {
    expect(issues(q('a', 'address'), { ...sample, notes: 'y'.repeat(60000) })).toEqual([
      { rule: 'type' },
    ])
    expect(issues(q('a', 'address'), { ...sample, notes: '' })).toEqual([{ rule: 'type' }])
  })

  it('still takes an optional part left out or empty', () => {
    expect(issues(q('a', 'address'), { ...sample, line2: undefined })).toBeUndefined()
    expect(issues(q('a', 'address'), { ...sample, line2: '' })).toBeUndefined()
  })
})
