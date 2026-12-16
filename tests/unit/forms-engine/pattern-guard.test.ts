// The guard on a free regular expression (FE-06, #332): only patterns that can't run away on an
// answer the engine has already capped are ever compiled and run.
import { describe, expect, it } from 'vitest'
import {
  PATTERN_MAX,
  STEP_BUDGET,
  checkDefinition,
  evaluate,
  patternFault,
  safePattern,
} from '../../../shared/forms/engine'
import type { Definition, Question } from '../../../shared/forms/engine'
import { TEXT_MAX } from '../../../shared/forms/engine/validation'

const SHORT = TEXT_MAX['text.short']
const LONG = TEXT_MAX['text.long']

const q = (type: Question['type'], value: string, more: Partial<Question> = {}): Question => ({
  kind: 'question',
  id: 'a',
  key: 'a',
  type,
  label: 'Reference',
  dataClass: type === 'text.long' ? 'free-text' : 'personal',
  validation: [{ rule: 'regex', value }],
  ...more,
})
const form = (question: Question): Definition => ({
  format: 1,
  pages: [{ id: 'p', title: 'Page', items: [question] }],
})
const codes = (def: Definition, allowRegex = true) =>
  checkDefinition(def, { allowRegex }).map((p) => `${p.code}:${p.params?.reason ?? p.params?.rule}`)

describe('patterns that could run away are refused', () => {
  it('refuses the classic catastrophic patterns', () => {
    for (const source of ['(a+)+$', '(a|a)*b', '(a*)*b', '(aa?)+$', '(\\d+)*x', '(.*a){10}'])
      for (const longest of [SHORT, LONG])
        expect(patternFault(source, longest), source).toBe('nested-repeat')
  })
  it('refuses any repeated group holding a choice or a quantifier, even when bounded', () => {
    for (const source of ['^(ab|cd)+$', '^(?:a|b){2,5}$', '^(?<x>a?b){2}$'])
      expect(patternFault(source, SHORT), source).toBe('nested-repeat')
    // Once only (`?`), a group may hold either.
    expect(patternFault('^(ab|cd)?x+$', SHORT)).toBeNull()
  })
  it('refuses backreferences, lookahead and lookbehind', () => {
    expect(patternFault('(a)\\1', SHORT)).toBe('backreference')
    expect(patternFault('(?<x>a)\\k<x>', SHORT)).toBe('backreference')
    for (const source of ['(?=a)a', '(?!a)b', '(?<=a)b', '(?<!a)b'])
      expect(patternFault(source, SHORT), source).toBe('lookaround')
  })
  it('refuses a pattern over the length cap, one that does not compile, and newer syntax', () => {
    expect(PATTERN_MAX).toBe(200)
    expect(patternFault('a'.repeat(PATTERN_MAX), SHORT)).toBeNull()
    expect(patternFault('a'.repeat(PATTERN_MAX + 1), SHORT)).toBe('too-long')
    // `u` mode: a lone brace or an unknown escape does not compile.
    for (const source of ['(', 'a{', '\\q', '[z-a]'])
      expect(patternFault(source, SHORT)).toBe('invalid')
    expect(patternFault('(?i:a)', SHORT)).toBe('invalid')
  })
  it('refuses a pattern whose worst case on the longest answer is too slow', () => {
    // Three open-ended repeats over the same letters, or two on a long answer.
    expect(patternFault('a*a*a*b', SHORT)).toBe('too-slow')
    expect(patternFault('^a*a*b$', SHORT)).toBeNull()
    expect(patternFault('^a*a*b$', LONG)).toBe('too-slow')
    // Not starting with ^ means trying again from every place.
    expect(patternFault('.*foo.*', SHORT)).toBe('too-slow')
  })
  it('counts a bounded repeat by its upper bound, since the engine re-matches its minimum', () => {
    // Security's review of #339: each took 86 to 550 ms on its worst answer when a bounded repeat
    // was counted by its range alone.
    const chain = (repeat: string, times: number) => `^${repeat.repeat(times)}b`
    expect(patternFault(chain('a{8,9}', 19), SHORT)).toBe('too-slow')
    expect(patternFault(chain('a{25,34}', 6), SHORT)).toBe('too-slow')
    expect(patternFault(chain('a{1500,1599}', 3), LONG)).toBe('too-slow')
    expect(patternFault(chain('a{800,809}', 6), LONG)).toBe('too-slow')
  })
  it('keeps the budget small enough that one response with many checked answers stays cheap', () => {
    // A repeating group can run a pattern up to 20 times per question, so each run must be cheap.
    expect(STEP_BUDGET).toBe(100_000)
    expect(patternFault('^a{0,9}a{0,9}a{0,9}a{0,9}a{0,9}a{0,9}b', SHORT)).toBe('too-slow')
  })
  it('allows ordinary patterns', () => {
    for (const source of [
      '^[A-Z]{2}\\d{6}$',
      '^\\p{L}+$',
      '^[A-Z]+-\\d+$',
      '\\bmeet\\b',
      '^\\u{1F600}+$',
      '^KM-[0-9]{4}$',
    ])
      expect(patternFault(source, SHORT), source).toBeNull()
    for (const source of [
      '^[A-Z]{2}\\d{6}[A-D]$',
      '^[A-Z]{1,2}\\d[A-Z\\d]? ?\\d[A-Z]{2}$',
      '^\\d{4}-\\d{2}-\\d{2}$',
    ])
      expect(patternFault(source, LONG), source).toBeNull()
    expect(patternFault('\\bmeet\\b', LONG)).toBeNull()
    expect(patternFault('^\\d+$', LONG)).toBeNull()
  })
  it('compiles only a safe pattern, with the u flag', () => {
    expect(safePattern('(a+)+$', SHORT)).toBeNull()
    expect(safePattern('^\\p{L}+$', SHORT)?.flags).toBe('u')
  })
})

describe('the regex rule in a form', () => {
  it('is allowed only where the platform allows it, and only on short and long text', () => {
    expect(codes(form(q('text.short', '^a$')))).toEqual([])
    expect(codes(form(q('text.long', '\\bmeet\\b')))).toEqual([])
    expect(codes(form(q('text.short', '^a$')), false)).toEqual(['wrong-rule:regex'])
    expect(codes(form(q('email', '^a$')))).toEqual(['wrong-rule:regex'])
    expect(codes(form(q('text.short', '(a+)+$')))).toEqual(['unsafe-pattern:nested-repeat'])
    expect(codes(form(q('text.long', '^a*a*b$')))).toEqual(['unsafe-pattern:too-slow'])
  })
  it('checks an answer against the pattern', () => {
    const def = form(q('text.short', '^KM-\\d{4}$'))
    const today = '2026-12-15'
    expect(evaluate(def, { a: 'KM-1234' }, { today }).issues).toEqual({})
    expect(evaluate(def, { a: ' KM-1234 ' }, { today }).issues).toEqual({})
    expect(evaluate(def, { a: 'KM-12' }, { today }).issues.a).toEqual([{ rule: 'regex' }])
  })
  it('never runs a pattern the guard refuses, even in a stored definition', () => {
    // A hand-written definition: publishing would refuse it, and the engine still never runs it.
    const def = form(q('text.short', '(a+)+$'))
    const started = Date.now()
    // Short enough that, if the guard were ever bypassed, this takes seconds and fails rather than
    // hanging the run; guarded, it takes microseconds.
    const result = evaluate(def, { a: `${'a'.repeat(28)}!` }, { today: '2026-12-15' })
    expect(result.issues).toEqual({})
    expect(Date.now() - started).toBeLessThan(1000)
  })
  it('never runs on an answer over the ceiling', () => {
    const def = form(q('text.short', '^a+$'))
    const result = evaluate(def, { a: 'a'.repeat(SHORT + 1) }, { today: '2026-12-15' })
    expect(result.issues.a).toEqual([{ rule: 'maxLength', params: { max: SHORT } }])
  })
  it('finishes quickly on the worst answers for the patterns it allows', () => {
    const today = '2026-12-15'
    for (const [type, source] of [
      ['text.short', '^a*a*b$'],
      ['text.short', '^[A-Z]+-\\d+$'],
      ['text.long', '^\\d+$'],
      ['text.long', '\\bmeet\\b'],
      // At the budget's edge on each ceiling, so a regression in the cost model shows up here.
      ['text.short', '^a{0,9}a{0,9}a{0,9}a{0,9}b'],
      ['text.long', '^a{0,9}a{0,9}a{0,9}a{0,9}b'],
    ] as const) {
      expect(patternFault(source, TEXT_MAX[type])).toBeNull()
      const def = form(q(type, source))
      for (const answer of ['a', 'A', '1', 'm'].map((c) => c.repeat(TEXT_MAX[type] - 1) + '!')) {
        const started = Date.now()
        evaluate(def, { a: answer }, { today })
        expect(Date.now() - started, `${source} on ${answer.slice(0, 3)}`).toBeLessThan(500)
      }
    }
  })
})

describe('a named pattern', () => {
  it('is only one of the named patterns, never a name off the object prototype', () => {
    const def = form(
      q('text.short', '', { validation: [{ rule: 'pattern', value: 'constructor' }] }),
    )
    expect(checkDefinition(def).map((p) => p.code)).toEqual(['wrong-rule'])
    expect(() => evaluate(def, { a: 'Sample' }, { today: '2026-12-15' })).not.toThrow()
  })
})
