// Kinmeet's rules over the forms engine (ADR-0011): the purpose decides what may be asked, who
// reads it and for how long; Turnstile is on public forms only; free text means a hand-over; and a
// second person approves anything that changes what is collected or who sees it.
import { describe, expect, it } from 'vitest'
import {
  checkDefinition,
  evaluate,
  localise,
  parseDefinition,
  translate,
  LOCALES,
  SOURCE_LOCALE,
} from '../../../shared/forms/engine'
import { siteLocales } from '../../../shared/site-locales'
import type { Definition, Question } from '../../../shared/forms/engine'
import { QUESTION_TYPES } from '../../../shared/forms/engine/types'
import { blankQuestion } from '../../../shared/forms/builder/edit'
import {
  hasFreeText,
  needsSecondApproval,
  classesFor,
  minimumClass,
  needsTurnstile,
  policyProblems,
  retentionMonths,
  type FormSettings,
} from '../../../shared/forms/policy'
import { hasSensitiveTerm } from '../../../shared/forms/copy'
import {
  trusteeApplication,
  trusteeApplicationSettings,
} from '../../../shared/forms/seeds/trustee-application'
import { purposes } from '../../../shared/privacy/purposes'
import { sayHello, sayHelloSettings } from '../../../shared/forms/seeds/say-hello'

const q = (id: string, type: Question['type'], more: Partial<Question> = {}): Question => ({
  kind: 'question',
  id,
  key: id,
  type,
  label: `Label ${id}`,
  // The least sensitive class the policy allows for the type, unless a test says otherwise.
  dataClass: minimumClass(type) === 'public' ? 'internal' : minimumClass(type),
  ...more,
})
const form = (items: Question[], more: Partial<Definition> = {}): Definition => ({
  format: 1,
  pages: [{ id: 'p1', title: 'One', items }],
  ...more,
})
const hello: FormSettings = { purpose: 'say_hello', readers: ['secretary'], audience: 'anyone' }
const codes = (def: Definition, settings: FormSettings) =>
  policyProblems(def, settings).map((p) => `${p.code}@${p.at}`)

describe('the purpose decides what may be asked', () => {
  it('allows the types its P3 field types cover', () => {
    expect(codes(form([q('a', 'text.short'), q('b', 'text.long')]), hello)).toEqual([])
  })
  it('refuses a type no field type of the purpose covers', () => {
    expect(codes(form([q('a', 'date'), q('b', 'file'), q('c', 'choice.single')]), hello)).toEqual([
      'question-type-not-allowed@a',
      'question-type-not-allowed@b',
      'question-type-not-allowed@c',
    ])
  })
  it('refuses a special-category question whatever its type', () => {
    expect(codes(form([q('a', 'text.short', { dataClass: 'special' })]), hello)).toEqual([
      'special-category@a',
    ])
  })
  it('refuses a purpose that is not in the reviewed list', () => {
    expect(codes(form([q('a', 'text.short')]), { ...hello, purpose: 'mailing_list' })).toEqual([
      'unknown-purpose@settings.purpose',
    ])
  })
  it('refuses free text, an "Other" answer included, where the purpose has none', () => {
    const noFreeText = { ...purposes.say_hello, freeText: false }
    const original = purposes.say_hello
    Object.assign(purposes, { say_hello: noFreeText })
    try {
      expect(codes(form([q('a', 'text.short')]), hello)).toEqual(['free-text-not-allowed@form'])
    } finally {
      Object.assign(purposes, { say_hello: original })
    }
    expect(hasFreeText(form([q('a', 'choice.single', { allowOther: true })]))).toBe(true)
    expect(hasFreeText(form([q('a', 'yesno')]))).toBe(false)
  })
})

describe('a question is never marked less sensitive than its type (FE-02)', () => {
  it('refuses a long text answer marked public, internal or personal', () => {
    for (const dataClass of ['public', 'internal', 'personal'] as const)
      expect(policyProblems(form([q('a', 'text.long', { dataClass })]), hello)).toEqual([
        {
          level: 'error',
          code: 'class-below-minimum',
          at: 'a',
          params: { minimum: 'free-text' },
        },
      ])
    expect(codes(form([q('a', 'text.long', { dataClass: 'free-text' })]), hello)).toEqual([])
  })
  it('refuses short text or an email address below personal', () => {
    expect(
      codes(
        form([
          q('a', 'text.short', { dataClass: 'public' }),
          q('b', 'text.short', { dataClass: 'internal' }),
          q('c', 'email', { dataClass: 'internal' }),
        ]),
        hello,
      ).filter((c) => !c.startsWith('question-type-not-allowed')),
    ).toEqual(['class-below-minimum@a', 'class-below-minimum@b', 'class-below-minimum@c'])
    expect(codes(form([q('a', 'text.short', { dataClass: 'personal' })]), hello)).toEqual([])
  })
  it('lets a closed question be public', () => {
    const settings = trusteeApplicationSettings
    expect(
      codes(form([q('a', 'yesno', { dataClass: 'public' })]), settings).filter((c) =>
        c.startsWith('class-below-minimum'),
      ),
    ).toEqual([])
  })
  it('names a minimum for every type where people write or give details', () => {
    expect(minimumClass('text.long')).toBe('free-text')
    for (const type of ['text.short', 'email', 'phone', 'url', 'address', 'file'] as const)
      expect(minimumClass(type)).toBe('personal')
    for (const type of ['yesno', 'choice.single', 'consent', 'number'] as const)
      expect(minimumClass(type)).toBe('public')
  })
  it('offers the builder only classes at or above the minimum, never special', () => {
    expect(classesFor('text.long')).toEqual(['free-text'])
    expect(classesFor('text.short')).toEqual(['personal', 'free-text'])
    expect(classesFor('yesno')).toEqual(['public', 'internal', 'personal', 'free-text'])
    for (const type of QUESTION_TYPES) {
      expect(classesFor(type)).toContain(minimumClass(type))
      expect(classesFor(type)).not.toContain('special')
    }
  })
  it('starts every new question at a class the policy allows', () => {
    const empty = form([])
    for (const type of QUESTION_TYPES) {
      const added = blankQuestion(empty, type, 'A')
      expect(classesFor(type), type).toContain(added.dataClass)
    }
    expect(blankQuestion(empty, 'text.short').dataClass).toBe('personal')
    expect(blankQuestion(empty, 'text.long').dataClass).toBe('free-text')
    expect(blankQuestion(empty, 'yesno').dataClass).toBe('internal')
  })
  it('accepts both seeds as they are', () => {
    expect(codes(trusteeApplication, trusteeApplicationSettings)).toEqual([])
    expect(codes(sayHello, sayHelloSettings)).toEqual([])
  })
})

describe('engine features the platform does not run are refused (FE-01)', () => {
  const stages = [
    { key: 'new', name: 'New', kind: 'pending' as const },
    { key: 'done', name: 'Done', kind: 'closed' as const },
  ]
  const withMove = (move: Record<string, unknown>) =>
    form([q('a', 'yesno')], {
      workflow: {
        stages,
        transitions: [{ key: 'm', from: 'new', to: 'done', label: 'Done', who: 'staff', ...move }],
      } as Definition['workflow'],
    })
  const refused = (def: Definition) =>
    policyProblems(def, trusteeApplicationSettings)
      .filter((p) => p.code === 'feature-not-supported')
      .map((p) => `${p.params?.feature}@${p.at}`)

  it('refuses quiz marking and answer keys', () => {
    expect(refused(form([q('a', 'yesno')], { marking: { show: 'score' } }))).toEqual([
      'marking@form',
    ])
    expect(refused(form([q('a', 'yesno', { answer: { correct: true } })]))).toEqual(['marking@a'])
  })
  it('refuses a move that happens by itself or for the person who answered', () => {
    expect(
      refused(
        withMove({
          who: 'system',
          when: { left: { answer: 'a' }, op: 'is', right: { value: true } },
        }),
      ),
    ).toEqual(['automatic-move@m'])
    expect(refused(withMove({ who: 'submitter' }))).toEqual(['submitter-move@m'])
  })
  it('refuses outcome actions', () => {
    expect(refused(withMove({ actions: [{ id: 'x', action: 'anything', map: {} }] }))).toEqual([
      'outcome-action@m',
    ])
  })
  it('refuses facts, attributes and marks in a condition or a calculation', () => {
    const def = form(
      [
        q('a', 'yesno', { visibleWhen: { left: { fact: 'anything' }, op: 'answered' } }),
        q('b', 'yesno', {
          required: {
            any: [{ left: { answer: 'a' }, op: 'is', right: [{ attribute: 'anything' }] }],
          },
        }),
      ],
      {
        calculations: [
          { id: 'c', key: 'c', type: 'number', expression: { marking: 'score' } },
          {
            id: 'd',
            key: 'd',
            type: 'number',
            expression: { fn: 'add', args: [{ value: 1 }, { fact: 'anything' }] },
          },
        ],
      },
    )
    expect(refused(def)).toEqual(['fact@a', 'attribute@b', 'marking@c', 'fact@d'])
  })
  it("finds them in routes, page conditions, chosen values and a move's condition, once each", () => {
    const fact = { left: { fact: 'anything' }, op: 'answered' as const }
    const def: Definition = {
      format: 1,
      pages: [
        {
          id: 'p1',
          title: 'One',
          items: [q('a', 'yesno')],
          routes: [{ when: { all: [fact, fact] }, to: { page: 'p2' } }],
        },
        {
          id: 'p2',
          title: 'Two',
          visibleWhen: { left: { attribute: 'anything' }, op: 'answered' },
          items: [q('b', 'yesno')],
        },
      ],
      calculations: [
        {
          id: 'c',
          key: 'c',
          type: 'number',
          expression: {
            fn: 'choose',
            when: fact,
            then: { attribute: 'anything' },
            else: { value: 0 },
          },
        },
      ],
      workflow: {
        stages,
        transitions: [
          {
            key: 'm',
            from: 'new',
            to: 'done',
            label: 'Done',
            who: 'system',
            when: { left: { marking: 'passed' }, op: 'is', right: { value: true } },
          },
        ],
      },
    }
    expect(refused(def)).toEqual([
      'fact@p1',
      'attribute@p2',
      'fact@c',
      'marking@move:m',
      'attribute@c',
      'automatic-move@m',
    ])
  })
  it('says nothing of a form that uses only what the platform runs', () => {
    expect(refused(withMove({}))).toEqual([])
    expect(refused(trusteeApplication)).toEqual([])
    expect(refused(sayHello)).toEqual([])
  })
})

describe('every text answer has a length limit (FE-05)', () => {
  const lengthCodes = (question: Question) =>
    policyProblems(form([question]), hello)
      .filter((p) => p.code.startsWith('length-limit'))
      .map((p) => `${p.code}@${p.at}:${p.params?.most}`)
  it('refuses a limit above the engine ceiling, and accepts one at it', () => {
    expect(
      lengthCodes(q('a', 'text.short', { validation: [{ rule: 'maxLength', value: 201 }] })),
    ).toEqual(['length-limit-too-long@a:200'])
    expect(
      lengthCodes(q('a', 'text.long', { validation: [{ rule: 'maxLength', value: 5000 }] })),
    ).toEqual([])
    expect(
      lengthCodes(
        q('a', 'text.long', {
          validation: [{ rule: 'maxLength', value: '9000' as unknown as number }],
        }),
      ),
    ).toEqual(['length-limit-too-long@a:5000'])
  })
  it('refuses an answer over the ceiling even when the question sets no limit', () => {
    const def = form([q('a', 'text.short'), q('b', 'text.long')])
    const run = (a: string, b: string) => evaluate(def, { a, b }, { today: '2026-12-15' })
    expect(run('x'.repeat(200), 'y'.repeat(5000)).valid).toBe(true)
    expect(run('x'.repeat(201), 'y'.repeat(5001)).issues).toEqual({
      a: [{ rule: 'maxLength', params: { max: 200 } }],
      b: [{ rule: 'maxLength', params: { max: 5000 } }],
    })
    // Spaces count too, so padding can't get round the ceiling.
    expect(run(' '.repeat(150) + 'x'.repeat(60), 'y').issues).toEqual({
      a: [{ rule: 'maxLength', params: { max: 200 } }],
    })
  })
  it("names the question's own lower limit, with its words, when an answer is over the ceiling", () => {
    const def = form([
      q('a', 'text.long', {
        validation: [{ rule: 'maxLength', value: 2000, message: 'A few sentences is plenty.' }],
      }),
      q('b', 'text.long', { validation: [{ rule: 'maxLength', value: 2000 }] }),
    ])
    const issues = evaluate(
      def,
      { a: 'y'.repeat(5001), b: 'y'.repeat(5001) },
      { today: '2026-12-15' },
    ).issues
    expect(issues).toEqual({
      a: [{ rule: 'maxLength', params: { max: 2000 }, message: 'A few sentences is plenty.' }],
      b: [{ rule: 'maxLength', params: { max: 2000 } }],
    })
  })
  it('counts a text question inside a group against the ceiling', () => {
    const def: Definition = {
      format: 1,
      pages: [
        {
          id: 'p1',
          title: 'One',
          items: [{ kind: 'group', id: 'g', key: 'g', label: 'G', items: [q('a', 'text.short')] }],
        },
      ],
    }
    const result = evaluate(def, { g: [{ a: 'x'.repeat(201) }] }, { today: '2026-12-15' })
    expect(result.valid).toBe(false)
    expect(JSON.stringify(result.issues)).toContain('"max":200')
  })
  it('starts new text questions with a lower limit of their own', () => {
    const empty = form([])
    expect(blankQuestion(empty, 'text.short', 'A').validation).toEqual([
      { rule: 'maxLength', value: 100 },
    ])
    expect(blankQuestion(empty, 'text.long', 'A').validation).toEqual([
      { rule: 'maxLength', value: 2000 },
    ])
  })
})

describe('readers and retention may only narrow', () => {
  it('refuses a reader the purpose does not allow, and a form with no readers', () => {
    expect(codes(form([q('a', 'text.short')]), { ...hello, readers: ['treasurer'] })).toEqual([
      'reader-not-allowed@settings.readers',
    ])
    expect(codes(form([q('a', 'text.short')]), { ...hello, readers: [] })).toEqual([
      'no-readers@settings.readers',
    ])
  })
  it('refuses a longer retention and keeps a shorter one', () => {
    expect(codes(form([q('a', 'text.short')]), { ...hello, retentionMonths: 13 })).toEqual([
      'retention-too-long@settings.retentionMonths',
    ])
    expect(retentionMonths(purposes.say_hello, { retentionMonths: 3 })).toBe(3)
    expect(retentionMonths(purposes.say_hello, {})).toBe(12)
    expect(retentionMonths(purposes.say_hello, { retentionMonths: 99 })).toBe(12)
  })
  it('refuses a reviewer who is not one of the readers', () => {
    const def = form([q('a', 'text.short')], {
      workflow: {
        stages: [
          {
            key: 'r',
            name: 'Review',
            kind: 'in_review',
            review: { mode: 'vote', reviewers: { role: 'treasurer' } },
          },
          { key: 'd', name: 'Done', kind: 'closed' },
        ],
        transitions: [{ key: 'm', from: 'r', to: 'd', label: 'Done', who: 'staff' }],
      },
    })
    expect(codes(def, hello)).toEqual(['reviewer-not-reader@r'])
  })
  it('refuses reviewers whose role may not read responses, and named people', () => {
    // Kinmeet has no list of people, and a reviewer must be able to open what they review (#173).
    const reviewAt = (review: NonNullable<Definition['workflow']>['stages'][number]['review']) =>
      form([q('a', 'text.short')], {
        workflow: {
          stages: [
            { key: 'r', name: 'Review', kind: 'in_review', review },
            { key: 'd', name: 'Done', kind: 'closed' },
          ],
          transitions: [{ key: 'm', from: 'r', to: 'd', label: 'Done', who: 'staff' }],
        },
      })
    const trustee = {
      ...hello,
      purpose: 'trustee_application',
      readers: ['secretary', 'chair'],
    } as const
    expect(codes(reviewAt({ mode: 'vote', reviewers: { role: 'chair' } }), trustee)).toEqual([
      'reviewer-cannot-read@r',
    ])
    expect(
      codes(reviewAt({ mode: 'vote', reviewers: { role: 'secretary', people: ['x'] } }), trustee),
    ).toEqual(['reviewer-people@r'])
    expect(codes(reviewAt({ mode: 'vote', reviewers: { role: 'secretary' } }), trustee)).toEqual([])
  })
  it('needs the roles named when only some roles may open the form', () => {
    expect(codes(form([q('a', 'text.short')]), { ...hello, audience: 'role' })).toEqual([
      'audience-roles-missing@settings.audience',
    ])
  })
})

describe('admin text follows the copy rules', () => {
  it('refuses banned terms and US spellings wherever an admin writes', () => {
    const def = form([
      q('a', 'text.short', { label: 'Which chapter are you in?', help: 'Pick a color' }),
    ])
    expect(codes(def, hello)).toEqual(['copy@item:a.label', 'copy@item:a.help'])
  })
})

describe('forms in Welsh', () => {
  const english = form([
    q('a', 'choice.single', {
      label: 'How did you hear about us?',
      options: [
        { id: 'friend', label: 'A friend' },
        { id: 'online', label: 'Online' },
      ],
    }),
  ])
  const welsh = (def: Definition) =>
    translate(
      translate(
        translate(
          translate(def, 'cy', 'item:a.label', 'Sut glywsoch chi amdanon ni?'),
          'cy',
          'item:a.option:friend',
          'Ffrind',
        ),
        'cy',
        'item:a.option:online',
        'Ar-lein',
      ),
      'cy',
      'page:p1.title',
      'Un',
    )
  const settings: FormSettings = {
    purpose: 'trustee_application',
    readers: ['secretary'],
    audience: 'anyone',
    locales: ['en-GB', 'cy'],
  }

  it('shows each piece in Welsh, keeps every id, and checks answers the same way', () => {
    const shown = localise(welsh(english), 'cy')
    const question = shown.pages[0]!.items[0] as Question
    expect(question.label).toBe('Sut glywsoch chi amdanon ni?')
    expect(question.options).toEqual([
      { id: 'friend', label: 'Ffrind' },
      { id: 'online', label: 'Ar-lein' },
    ])
    expect(shown.translations).toBeUndefined()
    const today = '2026-12-15'
    expect(evaluate(shown, { a: 'friend' }, { today })).toEqual(
      evaluate(localise(welsh(english), 'en-GB'), { a: 'friend' }, { today }),
    )
  })
  it('falls back to English for any piece not yet translated', () => {
    const partial = translate(english, 'cy', 'item:a.label', 'Sut glywsoch chi amdanon ni?')
    const question = localise(partial, 'cy').pages[0]!.items[0] as Question
    expect(question.options![0]!.label).toBe('A friend')
  })
  it('offers Welsh only once every piece is translated and up to date', () => {
    const partial = translate(english, 'cy', 'item:a.label', 'Sut glywsoch chi amdanon ni?')
    expect(codes(partial, settings)).toEqual([
      'translation-missing@page:p1.title',
      'translation-missing@item:a.option:friend',
      'translation-missing@item:a.option:online',
    ])
    expect(codes(partial, { ...settings, locales: ['en-GB'] })).toEqual([])
    expect(codes(welsh(english), settings)).toEqual([])
    expect(parseDefinition(welsh(english)).ok).toBe(true)
  })
  it('marks a translation outdated when the English changes, and refuses keys that no longer exist', () => {
    const changed = structuredClone(welsh(english))
    ;(changed.pages[0]!.items[0] as Question).label = 'Where did you hear about us?'
    ;(changed.pages[0]!.items[0] as Question).options!.pop()
    expect(codes(changed, settings)).toEqual([
      'translation-outdated@item:a.label',
      'translation-unknown@item:a.option:online',
    ])
  })
  it('does not need a second approver for a plain Welsh page title alone', () => {
    const before = { definition: welsh(english), settings }
    const retitled = translate(welsh(english), 'cy', 'page:p1.title', 'Amdanoch chi')
    expect(needsSecondApproval(before, { definition: retitled, settings })).toBe(false)
  })
  it('needs a second approver for new or changed Welsh asking text, which the term list cannot read', () => {
    // Made-up Welsh for "your health and medication": the English term list sees nothing in it.
    const sensitive = translate(
      welsh(english),
      'cy',
      'item:a.label',
      'Eich iechyd a’ch meddyginiaeth',
    )
    expect(hasSensitiveTerm({ cy: { text: 'Eich iechyd a’ch meddyginiaeth' } })).toBe(false)
    const before = { definition: welsh(english), settings }
    expect(needsSecondApproval(before, { definition: sensitive, settings })).toBe(true)
    // A Welsh translation added to a form that had none.
    const englishOnly = { definition: english, settings }
    expect(needsSecondApproval(englishOnly, { definition: welsh(english), settings })).toBe(true)
    // The same Welsh again needs nobody else.
    expect(needsSecondApproval(before, { definition: welsh(english), settings })).toBe(false)
  })
  it('needs a second approver to turn a language on, but not to turn it off', () => {
    const englishSettings: FormSettings = { ...settings, locales: ['en-GB'] }
    const off = { definition: welsh(english), settings: englishSettings }
    const on = { definition: welsh(english), settings }
    expect(needsSecondApproval(off, on)).toBe(true)
    expect(needsSecondApproval(on, off)).toBe(false)
  })
  it('needs a second approver when a translation brings in a sensitive term, in any language', () => {
    const before = { definition: english, settings }
    const health = translate(english, 'cy', 'item:a.label', 'Your health conditions and medication')
    expect(needsSecondApproval(before, { definition: health, settings })).toBe(true)
  })
})

describe('form languages and site languages', () => {
  it('every language the site is offered in is one a form can be offered in, with the same code', () => {
    for (const { code } of siteLocales) expect(LOCALES).toContain(code)
    expect(siteLocales[0]?.code).toBe(SOURCE_LOCALE)
  })
})

describe('Turnstile on public forms only', () => {
  it('is needed when anyone can open the form, and never otherwise', () => {
    expect(needsTurnstile({ audience: 'anyone' })).toBe(true)
    expect(needsTurnstile({ audience: 'signed_in' })).toBe(false)
    expect(needsTurnstile({ audience: 'role' })).toBe(false)
  })
})

describe('a second approver', () => {
  const base = { definition: form([q('a', 'text.short')]), settings: hello }
  it('is needed for a new form', () => {
    expect(needsSecondApproval(null, base)).toBe(true)
  })
  it('is not needed for a change of a page title alone', () => {
    const retitled: Definition = {
      ...base.definition,
      pages: [{ ...base.definition.pages[0]!, title: 'Your message' }],
    }
    expect(needsSecondApproval(base, { ...base, definition: retitled })).toBe(false)
  })
  it('is not needed for a plain rewording of a label, hint or options (founder, 15 December 2026)', () => {
    const changed = (question: Question) =>
      needsSecondApproval(base, { ...base, definition: form([question]) })
    expect(changed(q('a', 'text.short', { label: 'Your message to us' }))).toBe(false)
    expect(changed(q('a', 'text.short', { help: 'A few words is plenty.' }))).toBe(false)
    const options = (yes: string) =>
      form([
        q('a', 'choice.single', {
          options: [
            { id: 'o1', label: yes },
            { id: 'o2', label: 'No' },
          ],
        }),
      ])
    const choice = { definition: options('Yes'), settings: hello }
    expect(needsSecondApproval(choice, { ...choice, definition: options('Yes, please') })).toBe(
      false,
    )
  })
  it('is needed when a question changes what it collects: more than one answer, its scale or its rules (FE-07)', () => {
    const changed = (before: Question, after: Question) =>
      needsSecondApproval(
        { definition: form([before]), settings: trusteeApplicationSettings },
        { definition: form([after]), settings: trusteeApplicationSettings },
      )
    const options = [
      { id: 'o1', label: 'One' },
      { id: 'o2', label: 'Two' },
    ]
    const dropdown = q('a', 'choice.dropdown', { options })
    expect(changed(dropdown, { ...dropdown, multiple: true })).toBe(true)
    const scale = q('a', 'scale', { scale: { min: 1, max: 5 } })
    expect(changed(scale, { ...scale, scale: { min: 1, max: 10 } })).toBe(true)
    const capped = q('a', 'text.long', { validation: [{ rule: 'maxLength', value: 500 }] })
    expect(changed(capped, { ...capped, validation: [] })).toBe(true)
    // Lowering a limit collects less, but it still changes what is collected, so it is asked too.
    expect(changed(capped, { ...capped, validation: [{ rule: 'maxLength', value: 100 }] })).toBe(
      true,
    )
    expect(changed(capped, { ...capped, validation: [{ rule: 'maxLength', value: 4000 }] })).toBe(
      true,
    )
    // A rule's own message is wording, so the sensitive-term check covers it instead.
    expect(
      changed(capped, {
        ...capped,
        validation: [{ rule: 'maxLength', value: 500, message: 'Keep it short, please.' }],
      }),
    ).toBe(false)
  })
  it('is needed when a rewording brings in a sensitive term', () => {
    const reworded = form([q('a', 'text.short', { label: 'Any health needs we should know?' })])
    expect(needsSecondApproval(base, { ...base, definition: reworded })).toBe(true)
  })
  it('is needed when a stop is added or taken away', () => {
    const stop = { id: 'stop', title: 'Sorry', submits: false }
    const withStop = { ...base, definition: { ...base.definition, endings: [stop] } }
    expect(needsSecondApproval(base, withStop)).toBe(true)
    expect(needsSecondApproval(withStop, base)).toBe(true)
  })
  it('is needed when a route leads somewhere else, an ending starts storing, or the email question is added', () => {
    const routed = (to: { page: string } | { ending: string }, submits = false): Definition => ({
      format: 1,
      pages: [
        {
          id: 'p1',
          title: 'One',
          items: [q('a', 'yesno')],
          routes: [{ when: { left: { answer: 'a' }, op: 'is', right: { value: false } }, to }],
        },
        { id: 'p2', title: 'Two', items: [q('b', 'text.short')] },
      ],
      endings: [{ id: 'stop', title: 'Sorry', submits }],
    })
    const before = { definition: routed({ ending: 'stop' }), settings: hello }
    expect(
      needsSecondApproval(before, { definition: routed({ page: 'p2' }), settings: hello }),
    ).toBe(true)
    expect(
      needsSecondApproval(before, {
        definition: routed({ ending: 'stop' }, true),
        settings: hello,
      }),
    ).toBe(true)
    const withEmail: Definition = {
      ...base.definition,
      pages: [
        {
          ...base.definition.pages[0]!,
          items: [...base.definition.pages[0]!.items, { kind: 'respondent', id: 'respondent' }],
        },
      ],
    }
    expect(needsSecondApproval(base, { ...base, definition: withEmail })).toBe(true)
  })
  it('is needed when the stages or their moves change', () => {
    const staged = (to: string): Definition => ({
      ...base.definition,
      workflow: {
        stages: [
          { key: 'new', name: 'New', kind: 'pending' },
          { key: 'yes', name: 'Accepted', kind: 'approved' },
          { key: 'no', name: 'Declined', kind: 'declined' },
        ],
        transitions: [{ key: 'm', from: 'new', to, label: 'Move', who: 'staff' }],
      },
    })
    const before = { ...base, definition: staged('no') }
    expect(needsSecondApproval(before, { ...base, definition: staged('yes') })).toBe(true)
  })
  it('is needed for a new question, a changed type, a changed purpose, readers or audience', () => {
    const changed = (definition: Definition, settings: Partial<FormSettings> = {}) =>
      needsSecondApproval(base, { definition, settings: { ...hello, ...settings } })
    expect(changed(form([q('a', 'text.short'), q('b', 'text.short')]))).toBe(true)
    expect(changed(form([q('a', 'text.long')]))).toBe(true)
    expect(changed(base.definition, { readers: ['secretary', 'central_team'] })).toBe(true)
    expect(changed(base.definition, { audience: 'signed_in' })).toBe(true)
    expect(changed(base.definition, { purpose: 'trustee_application' })).toBe(true)
  })
  it('is needed for a change of logic', () => {
    const shown = form([
      q('a', 'text.short'),
      q('b', 'text.short', { visibleWhen: { left: { answer: 'a' }, op: 'answered' } }),
    ])
    const before = {
      definition: form([q('a', 'text.short'), q('b', 'text.short')]),
      settings: hello,
    }
    expect(needsSecondApproval(before, { definition: shown, settings: hello })).toBe(true)
  })
  it('is always needed for children, health or criminal records, even for a wording change', () => {
    const health = form([q('a', 'text.short', { label: 'Any health needs we should know about?' })])
    expect(
      needsSecondApproval({ ...base, definition: health }, { ...base, definition: health }),
    ).toBe(true)
  })
})

describe('the founding-trustee application', () => {
  const today = '2026-12-15'
  it('is a valid definition with no problems under its purpose', () => {
    expect(parseDefinition(trusteeApplication)).toMatchObject({ ok: true })
    expect(checkDefinition(trusteeApplication)).toEqual([])
    expect(policyProblems(trusteeApplication, trusteeApplicationSettings)).toEqual([])
  })
  it('asks about the person for a community name and a reply address only', () => {
    const personal = trusteeApplication.pages
      .flatMap((p) => p.items)
      .filter(
        (i) => i.kind === 'respondent' || (i.kind === 'question' && i.dataClass === 'personal'),
      )
      .map((i) => i.id)
    expect(personal).toEqual(['call_name', 'respondent'])
  })
  it('stops someone under 18 and stores nothing', () => {
    const result = evaluate(
      trusteeApplication,
      { over_18: false, call_name: 'Sample' },
      { today, guest: true },
    )
    expect(result.ending).toMatchObject({ id: 'under_18', submits: false })
    expect(result.route).toEqual(['checks'])
    expect(result.answers).toEqual({ over_18: false })
  })
  it('stops someone not independent of the founding team', () => {
    const result = evaluate(
      trusteeApplication,
      { over_18: true, connection: 'related' },
      { today, guest: true },
    )
    expect(result.ending).toMatchObject({ id: 'not_independent', submits: false })
  })
  it('takes a complete application', () => {
    const result = evaluate(
      trusteeApplication,
      {
        over_18: true,
        connection: 'friend',
        rules: true,
        call_name: 'Test Applicant',
        respondent: 'applicant@example.org',
        why: 'I would like to help a new network get started well.',
      },
      { today, guest: true },
    )
    expect(result.issues).toEqual({})
    expect(result.valid).toBe(true)
    expect(result.ending).toBeNull()
    expect(result.visible.friend_note).toBe(true)
  })
  it('needs a second approver, because it talks about criminal records checks', () => {
    expect(
      needsSecondApproval(null, {
        definition: trusteeApplication,
        settings: trusteeApplicationSettings,
      }),
    ).toBe(true)
  })
  it('uses Turnstile, being a public form, and offers the hand-over, having free text', () => {
    expect(needsTurnstile(trusteeApplicationSettings)).toBe(true)
    expect(hasFreeText(trusteeApplication)).toBe(true)
  })
})
