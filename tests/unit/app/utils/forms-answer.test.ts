import { describe, expect, it } from 'vitest'
import type { Question, Value } from '../../../../shared/forms/engine'
import { answerWords } from '../../../../app/utils/forms-answer'

// The words on the "check and send" step (#310). A wrong date or amount there is one people
// trust and won't check again (Kit, #331). Made-up questions and answers only.
const WORDS: Record<string, string> = {
  'forms.fill.review.not_answered': 'Not answered',
  'forms.fill.review.confirmed': 'Confirmed',
  'forms.fill.yes': 'Yes',
  'forms.fill.no': 'No',
  'forms.fill.other_option': 'Something else',
}
const t = (key: string, params?: Record<string, unknown>, plural?: number) => {
  if (key === 'forms.fill.stars') return plural === 1 ? '1 star' : `${String(params?.count)} stars`
  return WORDS[key] ?? key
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
const options = [
  { id: 'first', label: 'Sample first' },
  { id: 'second', label: 'Sample second' },
  { id: 'third', label: 'Sample third' },
]

const cases: [string, Question, Value, string, string?][] = [
  ['a date, in UK style', q('date'), '2026-12-15', '15 December 2026'],
  [
    'the first of a month, on the same day in any time zone',
    q('date'),
    '2026-03-01',
    '1 March 2026',
  ],
  ['a date and time', q('datetime'), '2026-12-15T14:30', '15 December 2026, 14:30'],
  ['a date and time with no time part', q('datetime'), '2026-12-15', '15 December 2026'],
  ['money, from whole pence', q('money'), 123450, '£1,234.50'],
  ['money under a pound', q('money'), 5, '£0.05'],
  ['a rating of one', q('rating'), 1, '1 star'],
  ['a rating of more than one', q('rating'), 4, '4 stars'],
  ['a scale', q('scale', { scale: { min: 1, max: 5 } }), 3, '3'],
  ['a single choice, by its label', q('choice.single', { options }), 'second', 'Sample second'],
  [
    'several choices, by their labels',
    q('choice.multiple', { options }),
    ['first', 'third'],
    'Sample first, Sample third',
  ],
  [
    'a ranking, one per line in the order given',
    q('choice.ranking', { options }),
    ['third', 'first', 'second'],
    'Sample third\nSample first\nSample second',
  ],
  [
    '"Something else", as the words given',
    q('choice.single', { options, allowOther: true }),
    'other',
    'Sample Group',
    'Sample Group',
  ],
  [
    '"Something else" with no words',
    q('choice.single', { options, allowOther: true }),
    'other',
    'Something else',
  ],
  ['yes', q('yesno'), true, 'Yes'],
  ['no', q('yesno'), false, 'No'],
  ['a yes or no that is not a yes or no', q('yesno'), 'true', 'Not answered'],
  ['a ticked box', q('consent'), true, 'Confirmed'],
  ['a box that is not ticked', q('consent'), false, 'Not answered'],
  [
    'an address, with its blank parts left out',
    q('address'),
    { line1: '1 Sample Street', line2: ' ', town: 'Sampletown', county: '', postcode: 'ZZ1 1ZZ' },
    '1 Sample Street\nSampletown\nZZ1 1ZZ',
  ],
  [
    'an address with every part blank',
    q('address'),
    { line1: '', town: ' ', postcode: '' },
    'Not answered',
  ],
  ['long text, as it was written', q('text.long'), 'Line one.\nLine two.', 'Line one.\nLine two.'],
  ['nothing', q('text.short'), undefined, 'Not answered'],
  ['an empty answer', q('text.short'), '', 'Not answered'],
  ['an empty list', q('choice.multiple', { options }), [], 'Not answered'],
  [
    'files, by their names, one per line',
    q('file'),
    [
      { id: 'file-1', name: 'sample-one.pdf', size: 1000, type: 'application/pdf' },
      { id: 'file-2', name: 'sample-two.png', size: 2000, type: 'image/png' },
    ],
    'sample-one.pdf\nsample-two.png',
  ],
  ['a file answer that is not a list of files', q('file'), 'sample.pdf', 'Not answered'],
]

describe('answerWords', () => {
  it.each(cases)('reads %s', (_, question, value, words, other) => {
    expect(answerWords(t, question, value, other).text).toBe(words)
  })

  it("marks an option's label as the author's words, and ours and the person's as not", () => {
    const choice = q('choice.single', { options, allowOther: true })
    expect(answerWords(t, choice, 'first').authors).toBe(true)
    expect(answerWords(t, choice, 'other', 'Sample Group').authors).toBe(false)
    expect(answerWords(t, q('yesno'), true).authors).toBe(false)
    expect(answerWords(t, q('text.short'), undefined)).toMatchObject({ empty: true })
  })
})
