import { describe, expect, it } from 'vitest'
import en from '../../../../i18n/locales/en-GB.json'
import type { Question } from '../../../../shared/forms/engine'
import { check } from '../../../../shared/forms/engine/validation'
import { issueMessage, serverIssue } from '../../../../app/utils/forms-issue'

// The words for an answer that needs another look, as the form and its error summary show them.
// Read from the real locale file, so a test fails if the words people see change by mistake.
// Made-up questions and answers only.
const t = (key: string, params: Record<string, unknown> = {}) => {
  const found = key
    .split('.')
    .reduce<unknown>((at, part) => (at as Record<string, unknown>)?.[part], en)
  if (typeof found !== 'string') return key
  return found
    .replace(/\{'([^']*)'\}/g, '$1')
    .replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? `{${name}}`))
}
const q = (type: Question['type'], extra: Partial<Question> = {}): Question => ({
  kind: 'question',
  id: 'sample',
  key: 'sample',
  type,
  label: 'Sample question',
  dataClass: 'internal',
  ...extra,
})
const context = { today: '2026-12-15', guest: true }
const say = (question: Question, value: unknown, required = false) =>
  issueMessage(t, check(question, value as never, required, context)[0]!, question.type)

describe('a required answer left empty', () => {
  it('asks for a tick on a consent box', () => {
    expect(say(q('consent'), undefined, true)).toBe('Tick the box to go on.')
  })

  it('asks for a choice where there are answers to choose from', () => {
    for (const type of ['choice.single', 'choice.multiple', 'yesno', 'rating', 'scale'] as const)
      expect(say(q(type, { options: [{ id: 'a', label: 'Sample a' }] }), undefined, true)).toBe(
        'Choose an answer.',
      )
  })

  it('asks for an answer anywhere else', () => {
    expect(say(q('text.short'), undefined, true)).toBe('Answer this question.')
  })

  it("keeps the author's own words where they wrote some", () => {
    expect(say(q('yesno', { requiredMessage: 'A made-up message.' }), undefined, true)).toBe(
      'A made-up message.',
    )
  })
})

describe('a date limit', () => {
  it('names the date the UK way', () => {
    const question = q('date', { validation: [{ rule: 'minDate', value: '2026-10-25' }] })
    expect(say(question, '2026-10-01')).toBe('This must be on or after 25 October 2026.')
  })

  it('names a date counted from today the UK way too', () => {
    const question = q('date', { validation: [{ rule: 'maxDate', value: { today: 10 } }] })
    expect(say(question, '2027-01-30')).toBe('This must be on or before 25 December 2026.')
  })
})

describe('an address', () => {
  it('says what a part-filled address is missing', () => {
    expect(say(q('address'), { line1: '1 Sample Street' })).toBe(
      'Enter the first line of the address, the town or city, and the postcode.',
    )
  })

  it('says which part is too long', () => {
    expect(
      say(q('address'), { line1: '1 Sample Street', town: 'Sampleton', postcode: 'X'.repeat(17) }),
    ).toBe('Keep the postcode to 16 characters or fewer.')
  })
})

it('gives an example of a phone number', () => {
  expect(say(q('phone'), 'not a number')).toBe('Enter a phone number, like 01632 960 001.')
})

describe('an answer the server turned down (#331)', () => {
  const words = (raw: unknown, question?: Question) =>
    issueMessage(t, serverIssue(raw, question, '2026-12-15'), question?.type)

  it('uses our words for the rule the server named', () => {
    expect(words({ rule: 'required' }, q('consent'))).toBe('Tick the box to go on.')
    expect(words({ rule: 'type' }, q('email'))).toBe(
      'Enter an email address, like name@example.com.',
    )
    expect(words({ rule: 'option' }, q('choice.single'))).toBe('Choose from the options given.')
  })

  it("fills in the question's own limit, and the author's words for it", () => {
    const question = q('date', {
      validation: [
        { rule: 'minDate', value: { today: 0 } },
        { rule: 'maxDate', value: '2027-01-31', message: 'A made-up limit message.' },
      ],
    })
    expect(words({ rule: 'minDate' }, question)).toBe('This must be on or after 15 December 2026.')
    expect(words({ rule: 'maxDate' }, question)).toBe('A made-up limit message.')
    expect(
      words(
        { rule: 'maxLength' },
        q('text.short', { validation: [{ rule: 'maxLength', value: 60 }] }),
      ),
    ).toBe('Keep it to 60 characters or fewer.')
  })

  it("gives a text answer's own ceiling where the question sets no limit", () => {
    expect(words({ rule: 'maxLength' }, q('text.short'))).toBe(
      'Keep it to 200 characters or fewer.',
    )
  })

  it('falls back to "check this answer" for a rule it has no words or numbers for', () => {
    expect(words({ rule: 'min' }, q('number'))).toBe('Check this answer and try again.')
    expect(words({ rule: 'made-up' }, q('text.short'))).toBe('Check this answer and try again.')
    expect(words(null)).toBe('Check this answer and try again.')
  })
})
