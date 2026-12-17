import { describe, expect, it } from 'vitest'
import type { Condition, Definition, Question, Route } from '../../../../shared/forms/engine'
import {
  formsConditionSentence,
  formsQuestionName,
  formsRouteTarget,
  formsTargetOf,
} from '../../../../app/utils/forms-logic'

// The builder's logic in words (ADR-0011, #216): a condition read back as a sentence. The keys
// stand in for the words, so each case shows which text was chosen.
const t = (key: string, params?: Record<string, string | number>) =>
  params ? `${key}${JSON.stringify(params)}` : key

const q = (id: string, label: string, extra: Partial<Question> = {}): Question =>
  ({
    kind: 'question',
    id,
    key: id,
    type: 'text.short',
    label,
    dataClass: 'internal',
    ...extra,
  }) as Question

const def: Definition = {
  format: 1,
  pages: [
    {
      id: 'p1',
      title: 'Page one',
      items: [
        q('age', 'Age', { type: 'number' } as Partial<Question>),
        q('colour', 'Colour', {
          type: 'choice.single',
          options: [
            { id: 'g', label: 'Green' },
            { id: 'b', label: ' ' },
          ],
          allowOther: true,
        }),
        q('unnamed', ''),
        q('when', 'Date', { type: 'date' } as Partial<Question>),
        q('ok', 'Agreed', { type: 'yesno' } as Partial<Question>),
      ],
    },
  ],
  calculations: [
    { id: 'c1', key: 'total', label: 'Total', type: 'number', expression: { value: 0 } },
    { id: 'c2', key: 'score', type: 'number', expression: { value: 0 } },
  ],
} as unknown as Definition

const say = (c: Condition) => formsConditionSentence(c, def, t)
const op = (name: string) => `forms.builder.operators.${name}`

describe('formsQuestionName', () => {
  it('uses the label, or says untitled when there is none', () => {
    expect(formsQuestionName({ label: ' Age ' }, t)).toBe('Age')
    expect(formsQuestionName({ label: '  ' }, t)).toBe('forms.fill.untitled')
    expect(formsQuestionName(undefined, t)).toBe('forms.fill.untitled')
  })
})

describe('route targets', () => {
  it('round-trips a page and an ending through the value a list chooses by', () => {
    const toPage: Route = { when: { all: [] }, to: { page: 'p2' } }
    const toEnding: Route = { when: { all: [] }, to: { ending: 'e1' } }
    expect(formsTargetOf(toPage)).toBe('page:p2')
    expect(formsTargetOf(toEnding)).toBe('ending:e1')
    expect(formsRouteTarget('page:p2')).toEqual({ page: 'p2' })
    expect(formsRouteTarget('ending:e1')).toEqual({ ending: 'e1' })
  })
})

describe('formsConditionSentence', () => {
  it('reads a comparison as question, operator and value', () => {
    expect(say({ left: { answer: 'age' }, op: 'at-least', right: { value: 18 } })).toBe(
      `Age ${op('at-least')} 18`,
    )
  })

  it('names options by label, by place when blank, and "other" in the site’s words', () => {
    expect(say({ left: { answer: 'colour' }, op: 'is', right: { option: 'g' } })).toBe(
      `Colour ${op('is')} Green`,
    )
    expect(say({ left: { answer: 'colour' }, op: 'is', right: { option: 'b' } })).toBe(
      `Colour ${op('is')} forms.builder.details.option_n{"n":2}`,
    )
    expect(say({ left: { answer: 'colour' }, op: 'is', right: { option: 'other' } })).toBe(
      `Colour ${op('is')} forms.fill.other_option`,
    )
    // An option that has gone is shown by its id rather than as nothing.
    expect(say({ left: { answer: 'colour' }, op: 'is', right: { option: 'gone' } })).toBe(
      `Colour ${op('is')} gone`,
    )
  })

  it('lists several values with commas, and a range with "and"', () => {
    expect(
      say({
        left: { answer: 'colour' },
        op: 'any-of',
        right: [{ option: 'g' }, { option: 'other' }],
      }),
    ).toBe(`Colour ${op('any-of')} Green, forms.fill.other_option`)
    expect(
      say({ left: { answer: 'age' }, op: 'between', right: [{ value: 13 }, { value: 17 }] }),
    ).toBe(`Age ${op('between')} 13 forms.builder.logic.and 17`)
  })

  it('leaves out the value for an operator that takes none', () => {
    expect(say({ left: { answer: 'unnamed' }, op: 'empty' })).toBe(
      `forms.fill.untitled ${op('empty')}`,
    )
  })

  it('says yes and no, today, days either side, and calculations by name or key', () => {
    expect(say({ left: { answer: 'ok' }, op: 'is', right: { value: true } })).toBe(
      `Agreed ${op('is')} forms.fill.yes`,
    )
    expect(
      say({ left: { answer: 'when' }, op: 'within-days', right: { today: true }, days: 7 }),
    ).toBe(
      `Date ${op('within-days')} forms.builder.logic.days_of{"days":7} forms.builder.logic.today`,
    )
    expect(say({ left: { calculation: 'c1' }, op: 'more-than', right: { value: 3 } })).toBe(
      `Total ${op('more-than')} 3`,
    )
    expect(
      say({ left: { calculation: 'c2' }, op: 'more-than', right: { calculation: 'gone' } }),
    ).toBe(`score ${op('more-than')} gone`)
  })

  it('joins groups, brackets the inner ones, and reads "none" as none of', () => {
    const adult: Condition = { left: { answer: 'age' }, op: 'at-least', right: { value: 18 } }
    const green: Condition = { left: { answer: 'colour' }, op: 'is', right: { option: 'g' } }
    expect(say({ all: [adult, green] })).toBe(
      `Age ${op('at-least')} 18 forms.builder.logic.join_all Colour ${op('is')} Green`,
    )
    expect(say({ all: [adult, { any: [green, adult] }] })).toBe(
      `Age ${op('at-least')} 18 forms.builder.logic.join_all (Colour ${op('is')} Green forms.builder.logic.join_any Age ${op('at-least')} 18)`,
    )
    // A group of one needs no brackets.
    expect(say({ all: [adult, { any: [green] }] })).toBe(
      `Age ${op('at-least')} 18 forms.builder.logic.join_all Colour ${op('is')} Green`,
    )
    expect(say({ none: [adult, green] })).toBe(
      `forms.builder.logic.none_of{"what":"Age ${op('at-least')} 18 forms.builder.logic.join_all Colour ${op('is')} Green"}`,
    )
  })

  it('says a group with nothing in it is empty', () => {
    expect(say({ any: [] })).toBe('forms.builder.logic.empty')
  })
})
