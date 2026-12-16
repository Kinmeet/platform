// "Check and send" (the founder's decision of 15 December 2026): a form may read everything back
// before sending, a question may link to a page the person should read, and a required question
// may say in its own words what is missing. Made-up forms only.
import { describe, expect, it } from 'vitest'
import {
  evaluate,
  nextStep,
  parseDefinition,
  reviewOf,
  textEntries,
} from '../../../shared/forms/engine'
import type { Definition, Question } from '../../../shared/forms/engine'
import { needsSecondApproval, policyProblems } from '../../../shared/forms/policy'
import type { FormSettings } from '../../../shared/forms/policy'

const today = '2026-11-17'
const q = (id: string, type: Question['type'], extra: Partial<Question> = {}): Question => ({
  kind: 'question',
  id,
  key: id,
  type,
  label: `Sample ${id}`,
  dataClass: 'internal',
  ...extra,
})

/** Two pages, a stop ending that doesn't send and one that does, and a repeating group. */
const form: Definition = {
  format: 1,
  presentation: { title: 'Sample form', review: true },
  pages: [
    {
      id: 'first',
      title: 'First',
      items: [
        q('go', 'choice.single', {
          required: true,
          options: [
            { id: 'on', label: 'Carry on' },
            { id: 'stop', label: 'Stop here' },
            { id: 'done', label: 'Finish here' },
          ],
        }),
        { kind: 'content', id: 'note', text: 'A made-up note.' },
        q('extra', 'text.short', {
          visibleWhen: { left: { answer: 'go' }, op: 'is', right: { option: 'done' } },
        }),
        { kind: 'respondent', id: 'respondent' },
      ],
      routes: [
        {
          when: { left: { answer: 'go' }, op: 'is', right: { option: 'stop' } },
          to: { ending: 'stopped' },
        },
        {
          when: { left: { answer: 'go' }, op: 'is', right: { option: 'done' } },
          to: { ending: 'finished' },
        },
      ],
    },
    {
      id: 'second',
      title: 'Second',
      items: [
        q('note_text', 'text.long', { dataClass: 'free-text' }),
        {
          kind: 'group',
          id: 'people',
          key: 'people',
          label: 'Sample group',
          items: [q('who', 'text.short')],
        },
      ],
    },
  ],
  endings: [
    { id: 'stopped', title: 'Stopped', message: 'Nothing was kept.', submits: false },
    { id: 'finished', title: 'Finished', message: 'Thanks.', submits: true },
  ],
}

describe('check and send', () => {
  it('reads back, not sends, after the last page when the form asks for it', () => {
    const e = evaluate(form, { go: 'on' }, { today })
    expect(nextStep(e, 'first', { review: true })).toEqual({ page: 'second' })
    expect(nextStep(e, 'second', { review: true })).toEqual({ review: true })
    // Without the option, the step is unchanged, so a page that doesn't know about it still works.
    expect(nextStep(e, 'second')).toEqual({ submit: true })
  })

  it('reads back before an ending that sends, and skips it before one that does not', () => {
    const finished = evaluate(form, { go: 'done' }, { today })
    expect(nextStep(finished, 'first', { review: true })).toEqual({ review: true })
    const stopped = evaluate(form, { go: 'stop' }, { today })
    expect(nextStep(stopped, 'first', { review: true })).toEqual({
      ending: form.endings![0],
    })
  })

  it('lists each page on the route with its visible questions and kept answers', () => {
    const e = evaluate(
      form,
      { go: 'on', extra: 'dropped because hidden', people: [{ who: 'Sample Person' }] },
      { today },
    )
    const pages = reviewOf(form, e)
    expect(pages.map((p) => [p.page, p.title])).toEqual([
      ['first', 'First'],
      ['second', 'Second'],
    ])
    expect(pages[0]!.lines.map((l) => [l.path, l.value])).toEqual([['go', 'on']])
    expect(pages[1]!.lines.map((l) => [l.path, l.value])).toEqual([
      ['note_text', undefined],
      ['people.0.who', 'Sample Person'],
    ])
  })

  it('reads back the questions in a row, and the words of an "Other" answer', () => {
    const colours = [
      { id: 'red', label: 'Red' },
      { id: 'blue', label: 'Blue' },
    ]
    const def: Definition = {
      format: 1,
      presentation: { review: true },
      pages: [
        {
          id: 'p',
          title: 'Page',
          items: [
            q('pick', 'choice.single', { options: colours, allowOther: true }),
            {
              kind: 'row',
              id: 'names',
              items: [q('first_name', 'text.short'), q('last_name', 'text.short')],
            },
            {
              kind: 'group',
              id: 'more',
              key: 'more',
              label: 'More',
              items: [q('also', 'choice.multiple', { options: colours, allowOther: true })],
            },
          ],
        },
      ],
    }
    expect(parseDefinition(def).ok).toBe(true)
    const e = evaluate(
      def,
      {
        pick: 'other',
        'pick:other': 'Sample green',
        first_name: 'Sample',
        last_name: 'Person',
        more: [{ also: ['red', 'other'], 'also:other': 'Sample teal' }, { also: ['blue'] }],
      },
      { today },
    )
    expect(reviewOf(def, e)[0]!.lines.map((l) => [l.path, l.value, l.other])).toEqual([
      ['pick', 'other', 'Sample green'],
      ['first_name', 'Sample', undefined],
      ['last_name', 'Person', undefined],
      ['more.0.also', ['red', 'other'], 'Sample teal'],
      ['more.1.also', ['blue'], undefined],
    ])
  })

  it('reads back the email address a signed-out person gave, as the email question', () => {
    const e = evaluate(
      form,
      { go: 'done', extra: 'Kept', respondent: 'sample@example.com' },
      { today, guest: true },
    )
    const [first] = reviewOf(form, e)
    expect(first!.lines.map((l) => [l.path, l.question.type, l.value])).toEqual([
      ['go', 'choice.single', 'done'],
      ['extra', 'text.short', 'Kept'],
      ['respondent', 'email', 'sample@example.com'],
    ])
  })

  it('only lists pages on the route', () => {
    const e = evaluate(form, { go: 'done' }, { today })
    expect(reviewOf(form, e).map((p) => p.page)).toEqual(['first'])
  })
})

describe('a link on a question', () => {
  const withLink = (href: string, label = 'Read the sample rules') =>
    parseDefinition({
      format: 1,
      pages: [{ id: 'p', title: 'Page', items: [q('ok', 'consent', { link: { href, label } })] }],
    })

  it('takes a full https address', () => {
    expect(withLink('https://www.example.org/sample-rules').ok).toBe(true)
  })

  it('refuses anything else', () => {
    for (const href of [
      'http://www.example.org/rules',
      'javascript:alert(1)',
      '/rules',
      'https://',
      'https://example.org/with space',
      'mailto:sample@example.com',
      'HTTPS://www.example.org/rules',
      '//www.example.org/rules',
      'https://[',
      'https://www.example.org@example.net/rules',
      'https://sample:secret@www.example.org/rules',
      `https://www.example.org/${'a'.repeat(500)}`,
    ])
      expect(withLink(href).ok, href).toBe(false)
    expect(withLink('https://www.example.org/rules', '').ok).toBe(false)
  })
})

describe('words an admin writes for links and required messages', () => {
  const settings: FormSettings = {
    purpose: 'trustee_application',
    readers: ['secretary'],
    audience: 'anyone',
  }
  const one = (extra: Partial<Question>): Definition => ({
    format: 1,
    pages: [{ id: 'p', title: 'Page', items: [q('ok', 'consent', { required: true, ...extra })] }],
  })

  it('can be translated, like the rest of the form', () => {
    const def = one({
      link: { href: 'https://www.example.org/rules', label: 'Read the sample rules' },
      requiredMessage: 'Tick the box to carry on.',
    })
    expect(textEntries(def).filter((e) => e.key.startsWith('item:ok.'))).toEqual([
      { key: 'item:ok.label', text: 'Sample ok' },
      { key: 'item:ok.link', text: 'Read the sample rules' },
      { key: 'item:ok.required', text: 'Tick the box to carry on.' },
    ])
  })

  it("gives the author's message when a required question is left empty (#310)", () => {
    const def = one({ requiredMessage: 'Tick the box to carry on.' })
    const found = evaluate(def, {}, { today: '2026-12-15' }).issues.ok
    expect(found).toEqual([{ rule: 'required', message: 'Tick the box to carry on.' }])
    // Without one, the platform's own words are used, as before.
    expect(evaluate(one({}), {}, { today: '2026-12-15' }).issues.ok).toEqual([{ rule: 'required' }])
  })

  it('follows the copy rules', () => {
    const def = one({
      link: { href: 'https://www.example.org/rules', label: 'Read the chapter rules' },
      requiredMessage: 'Pick a color to carry on.',
    })
    expect(
      policyProblems(def, settings)
        .filter((p) => p.code === 'copy')
        .map((p) => p.at),
    ).toEqual(['item:ok.link', 'item:ok.required'])
  })

  it('needs a second person when a link starts going somewhere else, not for new words', () => {
    const before = one({ link: { href: 'https://www.example.org/rules', label: 'Read the rules' } })
    const moved = one({ link: { href: 'https://www.example.net/rules', label: 'Read the rules' } })
    const reworded = one({
      link: { href: 'https://www.example.org/rules', label: 'Read the sample rules' },
    })
    const was = { definition: before, settings: { ...settings, audience: 'staff' as const } }
    const as = (definition: Definition) => ({ definition, settings: was.settings })
    expect(needsSecondApproval(was, as(reworded))).toBe(false)
    expect(needsSecondApproval(was, as(moved))).toBe(true)
  })

  it('needs a second person when a link is added or taken away', () => {
    const without = one({})
    const linked = one({ link: { href: 'https://www.example.org/rules', label: 'Read the rules' } })
    const staff = { ...settings, audience: 'staff' as const }
    expect(
      needsSecondApproval(
        { definition: without, settings: staff },
        { definition: linked, settings: staff },
      ),
    ).toBe(true)
    expect(
      needsSecondApproval(
        { definition: linked, settings: staff },
        { definition: without, settings: staff },
      ),
    ).toBe(true)
  })
})

describe('a heading on a question', () => {
  const settings: FormSettings = {
    purpose: 'trustee_application',
    readers: ['secretary'],
    audience: 'anyone',
  }
  const one = (extra: Partial<Question>): Definition => ({
    format: 1,
    pages: [{ id: 'p', title: 'Page', items: [q('ok', 'consent', { required: true, ...extra })] }],
  })

  it('parses', () => {
    const parsed = parseDefinition(one({ heading: 'Sample rules' }))
    expect(parsed.ok).toBe(true)
  })

  it('is refused when empty or over 120 characters', () => {
    expect(parseDefinition(one({ heading: '' })).ok).toBe(false)
    expect(parseDefinition(one({ heading: 'a'.repeat(121) })).ok).toBe(false)
    expect(parseDefinition(one({ heading: 'a'.repeat(120) })).ok).toBe(true)
  })

  it('can be translated, next to the label', () => {
    const def = one({ heading: 'Sample rules' })
    expect(textEntries(def).filter((e) => e.key.startsWith('item:ok.'))).toEqual([
      { key: 'item:ok.heading', text: 'Sample rules' },
      { key: 'item:ok.label', text: 'Sample ok' },
    ])
  })

  it('follows the copy rules', () => {
    const def = one({ heading: 'Chapter rules' })
    expect(
      policyProblems(def, settings)
        .filter((p) => p.code === 'copy')
        .map((p) => p.at),
    ).toEqual(['item:ok.heading'])
  })

  it('is read by the sensitive-term check', () => {
    const staff = { ...settings, audience: 'staff' as const }
    const before = one({ heading: 'Sample rules' })
    const after = one({ heading: 'Medical rules' })
    expect(
      needsSecondApproval(
        { definition: before, settings: staff },
        { definition: before, settings: staff },
      ),
    ).toBe(false)
    expect(
      needsSecondApproval(
        { definition: before, settings: staff },
        { definition: after, settings: staff },
      ),
    ).toBe(true)
  })
})
