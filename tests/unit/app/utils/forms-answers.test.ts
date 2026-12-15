import { describe, expect, it } from 'vitest'
import type { Definition, Question } from '../../../../shared/forms/engine'
import { formsAnswerPages, formsAnswerText } from '../../../../app/utils/forms-answers'

// A response's answers read back against its own version of the form (ADR-0011, #216). The keys
// stand in for the words, so each case shows which text was chosen. Made-up answers only.
const t = (key: string, params?: Record<string, string | number>) =>
  params ? `${key}${JSON.stringify(params)}` : key

const q = (id: string, label: string, extra: Partial<Question> = {}): Question =>
  ({
    kind: 'question',
    id,
    key: id,
    type: 'text.short',
    label,
    dataClass: 'personal',
    ...extra,
  }) as Question

const colour = q('colour', 'Favourite colour', {
  type: 'choice.multiple',
  options: [
    { id: 'g', label: 'Green' },
    { id: 'b', label: '' },
  ],
  allowOther: true,
})

describe('formsAnswerText', () => {
  it('shows nothing for a question with no answer', () => {
    for (const value of [null, undefined, ''])
      expect(formsAnswerText(q('a', 'A'), value, undefined, t)).toBe('')
  })

  it('reads yes, no and numbers in words the site owns', () => {
    expect(formsAnswerText(q('a', 'A'), true, undefined, t)).toBe('forms.fill.yes')
    expect(formsAnswerText(q('a', 'A'), false, undefined, t)).toBe('forms.fill.no')
    expect(formsAnswerText(q('a', 'A'), 0, undefined, t)).toBe('0')
  })

  it('gives free text back as it was typed', () => {
    expect(formsAnswerText(q('a', 'A'), 'Sample text', undefined, t)).toBe('Sample text')
  })

  it('names a chosen option by its label, or by its place when it has none yet', () => {
    expect(formsAnswerText(colour, 'g', undefined, t)).toBe('Green')
    expect(formsAnswerText(colour, 'b', undefined, t)).toBe('forms.builder.details.option_n{"n":2}')
  })

  it('shows an option the version no longer has by its id, never as blank', () => {
    expect(formsAnswerText(colour, 'gone', undefined, t)).toBe('gone')
  })

  it('shows what was typed for "other", or the word for other when nothing was', () => {
    expect(formsAnswerText(colour, 'other', 'Teal', t)).toBe('Teal')
    expect(formsAnswerText(colour, 'other', '', t)).toBe('forms.fill.other_option')
  })

  it('joins several choices, plain lists, and a list of objects by their names', () => {
    expect(formsAnswerText(colour, ['g', 'other'], 'Teal', t)).toBe('Green, Teal')
    // No question type gives a list of objects yet; the branch is ready for file uploads.
    expect(
      formsAnswerText(q('f', 'File', { type: 'text.long' }), [{ name: 'notes.pdf' }], undefined, t),
    ).toBe('notes.pdf')
    expect(formsAnswerText(q('l', 'List'), ['one', 'two'], undefined, t)).toBe('one, two')
  })

  it('joins an address, leaving out the lines that are empty', () => {
    expect(
      formsAnswerText(
        q('home', 'Address'),
        { line1: '1 Test Street', line2: '', town: 'Sampletown', postcode: 'ZZ1 1ZZ' },
        undefined,
        t,
      ),
    ).toBe('1 Test Street, Sampletown, ZZ1 1ZZ')
  })

  it('shows nothing for a value of a kind it does not know', () => {
    expect(formsAnswerText(q('a', 'A'), { unknown: 1 }, undefined, t)).toBe('')
  })
})

describe('formsAnswerPages', () => {
  const def: Definition = {
    format: 1,
    pages: [
      {
        id: 'p1',
        title: 'About you',
        items: [
          q('name', 'Your name'),
          q('blank', '  '),
          { kind: 'content', id: 'note', text: 'A note, not a question.' },
          { kind: 'row', id: 'r1', items: [q('first', 'First'), q('last', 'Last')] },
        ],
      },
      {
        id: 'p2',
        title: '',
        items: [
          {
            kind: 'group',
            id: 'kids',
            key: 'kids',
            label: 'Child',
            items: [q('kid', 'Name')],
          },
          { kind: 'group', id: 'pets', key: 'pets', label: '', items: [q('pet', 'Pet')] },
        ],
      },
      { id: 'p3', title: 'Nothing answered', items: [q('skipped', 'Skipped')] },
    ],
  } as Definition

  const pages = formsAnswerPages(
    def,
    {
      name: 'Test Person',
      blank: 'An answer to a question with no label yet',
      first: 'Test',
      last: '',
      kids: [{ kid: 'Sample One' }, { kid: 'Sample Two' }],
      pets: [{ pet: 'Sample Pet' }],
    },
    t,
  )

  it('leaves out a page with nothing answered on it', () => {
    expect(pages.map((p) => p.id)).toEqual(['p1', 'p2'])
  })

  it('reads a page in the form’s order, with unanswered questions and content left out', () => {
    expect(pages[0]).toMatchObject({ title: 'About you' })
    expect(pages[0]!.rows).toEqual([
      { key: 'name', label: 'Your name', text: 'Test Person', entry: null },
      {
        key: 'blank',
        label: 'forms.fill.untitled',
        text: 'An answer to a question with no label yet',
        entry: null,
      },
      { key: 'first', label: 'First', text: 'Test', entry: null },
    ])
  })

  it('names a page with no title by its place', () => {
    expect(pages[1]!.title).toBe('forms.fill.page_n{"n":2}')
  })

  it('gives each group entry its own rows, keyed by entry, under the group’s name', () => {
    expect(pages[1]!.rows).toEqual([
      { key: 'kid.0', label: 'Name', text: 'Sample One', entry: { name: 'Child', n: 1 } },
      { key: 'kid.1', label: 'Name', text: 'Sample Two', entry: { name: 'Child', n: 2 } },
      {
        key: 'pet.0',
        label: 'Pet',
        text: 'Sample Pet',
        entry: { name: 'forms.fill.entry{"n":1}', n: 1 },
      },
    ])
  })

  it('reads a group answer that is not a list as no entries', () => {
    const odd = formsAnswerPages(def, { kids: 'not a list' }, t)
    expect(odd).toEqual([])
  })
})
