import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import FormsFill from '../../../app/components/forms/FormsFill.vue'
import FormsFillQuestion from '../../../app/components/forms/FormsFillQuestion.vue'
import type { Answers, Definition, Item, Question, Value } from '../../../shared/forms/engine'
import { check } from '../../../shared/forms/engine/validation'

// The form as a person fills it in (ADR-0011, #173): the accessibility points from the review of
// the public form page (Robin, #181). Made-up questions and answers only.

let wrappers: { unmount: () => void }[] = []
afterEach(() => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers = []
})

const scale: Question = {
  kind: 'question',
  id: 'likely',
  key: 'likely',
  type: 'scale',
  label: 'How likely are you to come again?',
  required: true,
  dataClass: 'internal',
  scale: { min: 1, max: 5, minLabel: 'Not at all likely', maxLabel: 'Very likely' },
}

async function question(props: { question: Question } & Record<string, unknown>) {
  const wrapper = await mountSuspended(FormsFillQuestion, {
    props: { required: false, ...props },
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  return wrapper
}

describe('a scale question', () => {
  it('is a radio group named by the question, with the end labels on the first and last choice', async () => {
    const wrapper = await question({
      question: scale,
      required: true,
      issues: [{ rule: 'required' }],
    })
    const group = wrapper.find('fieldset')
    expect(group.find('legend').text()).toContain(scale.label)
    // Wrong answers are marked on the radio group itself, where the arrow keys move; ARIA 1.2
    // gives aria-invalid no meaning on a plain group (Robin, #313).
    expect(wrapper.find('[role="radiogroup"]').attributes('aria-invalid')).toBe('true')
    const describedBy = group.attributes('aria-describedby') ?? ''
    expect(describedBy).not.toBe('')
    const radios = wrapper.findAll('[role="radio"]')
    expect(radios).toHaveLength(5)
    expect(wrapper.text()).toContain('Not at all likely')
    expect(wrapper.text()).toContain('Very likely')
    // The error is tied to the group, so it is heard on entering it.
    const error = describedBy
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ')
    expect(error).toContain('Choose an answer.')
  })

  it('gives the number chosen', async () => {
    const wrapper = await question({ question: scale })
    await wrapper.findAll('[role="radio"]')[3]!.trigger('click')
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([4])
  })
})

describe('a short-text question that names what it asks for (#222)', () => {
  const name: Question = {
    kind: 'question',
    id: 'call',
    key: 'call',
    type: 'text.short',
    label: 'What should we call you?',
    dataClass: 'personal',
  }

  it('tells the browser, so it can offer to fill it in', async () => {
    const wrapper = await question({ question: { ...name, autocomplete: 'nickname' } })
    expect(wrapper.find('input').attributes('autocomplete')).toBe('nickname')
  })

  it('asks the browser not to guess when the question names nothing', async () => {
    const wrapper = await question({ question: name })
    expect(wrapper.find('input').attributes('autocomplete')).toBe('off')
  })
})

describe('the "Something else" box', () => {
  it('has a visible label that stays, and is named with its question', async () => {
    const choice: Question = {
      kind: 'question',
      id: 'heard',
      key: 'heard',
      type: 'choice.single',
      label: 'Where did you hear about us?',
      required: false,
      dataClass: 'internal',
      allowOther: true,
      options: [{ id: 'friend', label: 'A friend' }],
    }
    const wrapper = await question({ question: choice, modelValue: 'other' })
    const label = wrapper.find('label[for$="-other"]')
    expect(label.text()).toBe('Tell us what')
    const input = wrapper.find('input[aria-labelledby]')
    expect(input.attributes('placeholder')).toBeUndefined()
    const name = (input.attributes('aria-labelledby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent?.trim())
      .join(' ')
    expect(name).toBe('Tell us what Where did you hear about us?')
  })
})

/** An input's accessible name, as far as these tests need: aria-labelledby, aria-label, then its label. */
function nameOf(input: Element) {
  const ids = input.getAttribute('aria-labelledby')
  if (ids)
    return ids
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent?.trim())
      .join(' ')
  const label = input.getAttribute('aria-label')
  if (label) return label
  const labels = (input as HTMLInputElement).labels
  return labels?.length ? [...labels].map((l) => l.textContent?.trim()).join(' ') : ''
}

/**
 * What an input's aria-describedby reads. Every id it names must be on the page: a reference to
 * nothing is silently dropped, so a test that only reads the attribute would miss it (Kit, #248).
 */
function describedBy(input: Element) {
  const ids = (input.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean)
  for (const id of ids) expect(document.getElementById(id), `#${id} is on the page`).not.toBeNull()
  return ids.map((id) => document.getElementById(id)!.textContent ?? '').join(' ')
}

/** Every part has an id of its own (WCAG 4.1.1, APP-09), a name, and the field's error and help. */
function expectOwnParts(inputs: Element[], names: string[]) {
  const ids = inputs.map((i) => i.id)
  expect(ids.every(Boolean)).toBe(true)
  expect(new Set(ids).size).toBe(ids.length)
  for (const id of ids) expect(document.querySelectorAll(`[id="${id}"]`)).toHaveLength(1)
  expect(inputs.map(nameOf)).toEqual(names)
  for (const input of inputs) {
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(describedBy(input)).toContain('Answer this question.')
  }
}

describe('an address question', () => {
  const home: Question = {
    kind: 'question',
    id: 'home',
    key: 'home',
    type: 'address',
    label: 'Group address',
    required: true,
    dataClass: 'personal',
  }

  it('groups its parts under the question', async () => {
    const wrapper = await question({ question: home, required: true })
    const group = wrapper.find('fieldset')
    expect(group.find('legend').text()).toBe('Group address')
    expect(group.findAll('input')).toHaveLength(5)
  })

  it('tells screen readers which parts a required address needs, and none for an optional one (B26)', async () => {
    const required = await question({ question: home, required: true })
    expect(required.findAll('input').map((i) => i.attributes('aria-required'))).toEqual([
      'true',
      undefined,
      'true',
      undefined,
      'true',
    ])
    const optional = await question({ question: { ...home, required: false } })
    for (const input of optional.findAll('input'))
      expect(input.attributes('aria-required')).toBeUndefined()
  })

  it('gives each part its own id and name, with the error on each (#212)', async () => {
    const wrapper = await question({
      question: home,
      required: true,
      issues: [{ rule: 'required' }],
    })
    expectOwnParts(
      wrapper.findAll('input').map((i) => i.element),
      [
        'Address line 1',
        'Address line 2 (optional)',
        'Town or city',
        'County (optional)',
        'Postcode',
      ],
    )
  })

  it('keeps ids apart when two addresses and a date and time are on one page (#212)', async () => {
    const wrapper = await fill({
      definition: {
        format: 1,
        pages: [
          {
            id: 'p1',
            title: 'Where and when',
            items: [
              home,
              { ...home, id: 'work', key: 'work', label: 'Meet address' },
              {
                kind: 'question',
                id: 'when',
                key: 'when',
                type: 'datetime',
                label: 'When is the meet?',
                required: false,
                dataClass: 'internal',
              },
            ],
          },
        ],
      },
    })
    const ids = wrapper.findAll('input').map((i) => i.element.id)
    expect(ids).toHaveLength(12)
    expect(ids.every(Boolean)).toBe(true)
    expect(new Set(ids).size).toBe(12)
  })
})

/** Types into each part of a date or time field in turn, as a person would with the keys. */
async function typeParts(group: Element, parts: string[]) {
  const segments = [...group.querySelectorAll<HTMLElement>('[data-slot="segment"]')].filter(
    (el) => el.dataset.segment !== 'literal',
  )
  for (const [i, text] of parts.entries()) {
    const segment = segments[i]!
    segment.focus()
    for (const key of text) {
      segment.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
      await nextTick()
    }
  }
  await flushPromises()
}

describe('a date and time question', () => {
  const when: Question = {
    kind: 'question',
    id: 'when',
    key: 'when',
    type: 'datetime',
    label: 'When is the meet?',
    required: true,
    dataClass: 'internal',
  }
  const fields = (wrapper: { element: Element }) => [
    ...wrapper.element.querySelectorAll<HTMLElement>('[role="group"]'),
  ]

  it('is a group named by the question, with a date and a time of their own (#212)', async () => {
    const wrapper = await question({
      question: { ...when, help: 'A made-up hint.' },
      required: true,
      issues: [{ rule: 'required' }],
    })
    const group = wrapper.find('fieldset')
    expect(group.find('legend').text()).toBe('When is the meet?')
    // Each part is a group of its own (day, month, year; hours, minutes), with its own name, and
    // the field's error and hint.
    const parts = fields(wrapper)
    expect(parts.map(nameOf)).toEqual(['Date', 'Time'])
    for (const part of parts) {
      expect(part.getAttribute('aria-invalid')).toBe('true')
      expect(describedBy(part)).toContain('Answer this question.')
    }
    const ids = wrapper.findAll('input').map((i) => i.element.id)
    expect(ids.every(Boolean)).toBe(true)
    expect(new Set(ids).size).toBe(2)
    // The hint stays on the page beside the error, and both reach each part, so it is there
    // exactly when it is needed (Kit and Robin, #248).
    expect(wrapper.text()).toContain('A made-up hint.')
    for (const field of fields(wrapper)) expect(describedBy(field)).toContain('A made-up hint.')
  })

  it('never uses the browser’s own date or time picker (B27)', async () => {
    const wrapper = await question({ question: when })
    // Only Nuxt UI's hidden copies of the value, which no one sees or reaches.
    for (const input of wrapper.findAll('input')) {
      expect(input.attributes('aria-hidden')).toBe('true')
      expect(input.attributes('tabindex')).toBe('-1')
    }
  })

  it('asks for the day first, then the month, then the year, and the time on the 24-hour clock', async () => {
    const wrapper = await question({ question: when })
    const [date, time] = fields(wrapper)
    const parts = (field: Element) =>
      [...field.querySelectorAll<HTMLElement>('[data-slot="segment"]')]
        .map((el) => el.dataset.segment)
        .filter((part) => part !== 'literal')
    expect(parts(date!)).toEqual(['day', 'month', 'year'])
    expect(parts(time!)).toEqual(['hour', 'minute'])
    // Each part says what it is, in the site's language.
    expect(
      [...date!.querySelectorAll('[data-slot="segment"][aria-label]')].map((el) =>
        el.getAttribute('aria-label'),
      ),
    ).toEqual(['day', 'month', 'year'])
  })

  it('gives the error and hint to every part a person types in, not only the group (Robin, #435)', async () => {
    const segments = (wrapper: { element: Element }) =>
      [...wrapper.element.querySelectorAll<HTMLElement>('[role="spinbutton"]')].filter(
        (el) => el.dataset.segment !== 'literal',
      )
    for (const type of ['datetime', 'date', 'time'] as const) {
      const wrapper = await question({
        question: { ...when, id: type, type, help: 'A made-up hint.' },
        required: true,
        issues: [{ rule: 'required' }],
      })
      const parts = segments(wrapper)
      expect(parts.map((el) => el.dataset.segment)).toEqual(
        {
          datetime: ['day', 'month', 'year', 'hour', 'minute'],
          date: ['day', 'month', 'year'],
          time: ['hour', 'minute'],
        }[type],
      )
      // ARIA allows no aria-required on a group, so only the parts say it (axe, aria-allowed-attr).
      for (const group of fields(wrapper)) expect(group.hasAttribute('aria-required')).toBe(false)
      const ids = (fields(wrapper)[0]!.getAttribute('aria-describedby') ?? '').split(' ')
      const error = ids.find((id) =>
        document.getElementById(id)?.textContent?.includes('Answer this question.'),
      )
      expect(error).toBeTruthy()
      for (const part of parts) {
        // Focus lands on the part, so the part is what a screen reader describes.
        expect((part.getAttribute('aria-describedby') ?? '').split(' ')).toContain(error)
        expect(describedBy(part)).toContain('A made-up hint.')
        expect(part.getAttribute('aria-invalid')).toBe('true')
        expect(part.getAttribute('aria-required')).toBe('true')
      }

      // Put right, the parts say so too.
      await wrapper.setProps({ issues: [] })
      await flushPromises()
      for (const part of segments(wrapper)) {
        expect(part.hasAttribute('aria-invalid')).toBe(false)
        expect(describedBy(part)).toBe('A made-up hint.')
      }
    }
  })

  it('does not mark the parts of an optional date as required', async () => {
    const wrapper = await question({ question: { ...when, required: false } })
    const parts = [...wrapper.element.querySelectorAll('[role="spinbutton"]')]
    expect(parts.length).toBeGreaterThan(0)
    for (const part of parts) expect(part.hasAttribute('aria-required')).toBe(false)
  })

  it('ties the hint to each part when nothing is wrong', async () => {
    const wrapper = await question({ question: { ...when, help: 'A made-up hint.' } })
    for (const field of fields(wrapper)) {
      expect(field.getAttribute('aria-invalid')).toBe('false')
      expect(describedBy(field)).toBe('A made-up hint.')
    }
  })

  it('still gives a date and a time as one answer', async () => {
    const wrapper = await question({ question: when })
    wrapper.setProps({
      'onUpdate:modelValue': (value: Value) => wrapper.setProps({ modelValue: value }),
    })
    const [date, time] = fields(wrapper)
    await typeParts(date!, ['20', '12', '2026'])
    await typeParts(time!, ['18', '30'])
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['2026-12-20T18:30'])
  })

  it('shows an answer already given in its parts', async () => {
    const wrapper = await question({ question: when, modelValue: '2026-12-20T18:30' })
    const [date, time] = fields(wrapper)
    const shown = (field: Element) =>
      [...field.querySelectorAll('[data-slot="segment"]')].map((el) => el.textContent?.trim())
    expect(shown(date!).join('')).toBe('20/12/2026')
    expect(shown(time!).join('')).toBe('18:30')
  })

  it('never takes a date on its own for midnight', async () => {
    const wrapper = await question({ question: when })
    wrapper.setProps({
      'onUpdate:modelValue': (value: Value) => wrapper.setProps({ modelValue: value }),
    })
    await typeParts(fields(wrapper)[0]!, ['20', '12', '2026'])
    // Kept as it is, so the engine says a time is needed too, not stored as 00:00.
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['2026-12-20'])
    expect(check(when, '2026-12-20', true, { today: '2026-12-15', guest: true })).toEqual([
      { rule: 'type' },
    ])
  })

  it('keeps a time typed first when the date follows', async () => {
    const wrapper = await question({ question: when })
    wrapper.setProps({
      'onUpdate:modelValue': (value: Value) => wrapper.setProps({ modelValue: value }),
    })
    const [date, time] = fields(wrapper)
    await typeParts(time!, ['18', '30'])
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['T18:30'])
    await typeParts(date!, ['20', '12', '2026'])
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['2026-12-20T18:30'])
  })

  it('gives a date question its calendar date, and a time question its time (B27)', async () => {
    const day = await question({ question: { ...when, id: 'day', type: 'date' } })
    expect(day.find('fieldset legend').text()).toBe('When is the meet? (optional)')
    await typeParts(fields(day)[0]!, ['05', '03', '2027'])
    expect(day.emitted('update:modelValue')?.at(-1)).toEqual(['2027-03-05'])
    // The calendar button says which date it sets.
    expect(day.find('button[aria-label]').attributes('aria-label')).toBe(
      'Choose a date from a calendar: When is the meet?',
    )
    const at = await question({ question: { ...when, id: 'at', type: 'time' } })
    await typeParts(fields(at)[0]!, ['09', '05'])
    expect(at.emitted('update:modelValue')?.at(-1)).toEqual(['09:05'])
  })
})

const grouped: Definition = {
  format: 1,
  pages: [
    {
      id: 'p1',
      title: 'Y bobl',
      items: [
        {
          kind: 'group',
          id: 'people',
          key: 'people',
          label: 'Pobl',
          min: 1,
          items: [
            {
              kind: 'question',
              id: 'name',
              key: 'name',
              type: 'text.short',
              label: 'Enw',
              required: true,
              dataClass: 'personal',
            },
          ],
        },
      ],
    },
  ],
}

async function fill(props: { definition: Definition } & Record<string, unknown>) {
  const wrapper = await mountSuspended(FormsFill, {
    props: { context: { today: '2026-12-15', guest: true }, ...props },
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  return wrapper
}

describe('a repeating group', () => {
  it('makes each entry a named group, says which entry an error is in, and moves focus sensibly', async () => {
    const wrapper = await fill({ definition: grouped, modelValue: { people: [{}, {}] } })
    const entries = wrapper.findAll('fieldset fieldset')
    // The legend must be the fieldset's first child, or it does not name the group.
    expect(entries.map((e) => e.element.firstElementChild?.tagName)).toEqual(['LEGEND', 'LEGEND'])
    expect(entries.map((e) => e.element.firstElementChild?.textContent?.trim())).toEqual([
      'Entry 1',
      'Entry 2',
    ])

    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Send')!
      .trigger('click')
    await flushPromises()
    // The focused error summary (it is no longer an alert, APP-14).
    const summary = wrapper.find('[data-testid="error-summary"]')
    expect(document.activeElement).toBe(summary.element)
    // Each link says which entry and question, and what to do (#308).
    expect(summary.findAll('li').map((li) => li.text().replace(/\s+/g, ' '))).toEqual([
      'Entry 1, Enw: Answer this question.',
      'Entry 2, Enw: Answer this question.',
    ])

    // Adding one takes focus to its first field, not its remove button.
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Add another')!
      .trigger('click')
    await nextTick()
    await nextTick()
    expect(document.activeElement?.tagName).toBe('INPUT')
    expect(document.activeElement?.closest('fieldset')?.id).toBe('entry-people-2')

    // Removing the first entry leaves focus on the entry now in its place.
    await wrapper.find('button[aria-label="Remove entry 1"]').trigger('click')
    await nextTick()
    await nextTick()
    expect(document.activeElement?.id).toBe('entry-people-0')
  })

  it('says an entry was removed and can put it back where it was (B29)', async () => {
    const wrapper = await fill({
      definition: grouped,
      modelValue: { people: [{ name: 'Sample One' }, { name: 'Sample Two' }] },
    })
    const status = () => wrapper.find('.forms-fill__removed [role="status"]')
    // The polite region is there before anything is removed, so what it says is announced.
    expect(status().exists()).toBe(true)
    expect(status().text()).toBe('')
    expect(wrapper.find('button[aria-label^="Undo"]').exists()).toBe(false)

    await wrapper.find('button[aria-label="Remove entry 1"]').trigger('click')
    await flushPromises()
    expect(status().text()).toBe('Entry 1 removed.')
    const undo = wrapper.find('button[aria-label="Undo removing entry 1"]')
    expect(undo.text()).toBe('Undo')
    expect(wrapper.findAll('fieldset fieldset')).toHaveLength(1)

    await undo.trigger('click')
    await flushPromises()
    // Back in its place, first, with focus on it, and the notice gone.
    const values = wrapper
      .findAll('fieldset fieldset input')
      .map((i) => (i.element as HTMLInputElement).value)
    expect(values).toEqual(['Sample One', 'Sample Two'])
    expect(document.activeElement?.id).toBe('entry-people-0')
    // Saying it is back, so someone who can't see the list hears that Undo worked.
    expect(status().text()).toBe('Entry 1 put back.')
    expect(wrapper.find('button[aria-label^="Undo"]').exists()).toBe(false)
  })

  it('never offers to put back an entry from answers that were started again', async () => {
    const wrapper = await fill({
      definition: grouped,
      modelValue: { people: [{ name: 'Sample One' }, { name: 'Sample Two' }] },
    })
    await wrapper.find('button[aria-label="Remove entry 1"]').trigger('click')
    await flushPromises()
    await (wrapper.vm as unknown as { restart: () => Promise<void> }).restart()
    await flushPromises()
    expect(wrapper.find('button[aria-label^="Undo"]').exists()).toBe(false)
    expect(wrapper.find('.forms-fill__removed [role="status"]').text()).toBe('')
  })

  it('forgets the removed entry once the answers are sent, so "Send another" cannot bring it back', async () => {
    const wrapper = await fill({
      definition: grouped,
      modelValue: { people: [{ name: 'Sample One' }, { name: 'Sample Two' }] },
      send: async () => true,
    })
    await wrapper.find('button[aria-label="Remove entry 1"]').trigger('click')
    await flushPromises()
    await press(wrapper, 'Send')
    expect(wrapper.emitted('ended')?.at(-1)).toEqual(['sent'])
    await (wrapper.vm as unknown as { restart: () => Promise<void> }).restart()
    await flushPromises()
    expect(wrapper.find('button[aria-label^="Undo"]').exists()).toBe(false)
  })

  it('stops offering Undo once another entry is added', async () => {
    const wrapper = await fill({ definition: grouped, modelValue: { people: [{}, {}] } })
    await wrapper.find('button[aria-label="Remove entry 2"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('button[aria-label="Undo removing entry 2"]').exists()).toBe(true)
    await press(wrapper, 'Add another')
    expect(wrapper.find('button[aria-label^="Undo"]').exists()).toBe(false)
  })
})

describe('the language of the author’s words', () => {
  it('marks the author’s text and not ours', async () => {
    const wrapper = await fill({ definition: grouped, textLang: 'cy' })
    expect(wrapper.find('h2').attributes('lang')).toBe('cy')
    expect(wrapper.find('fieldset > legend').attributes('lang')).toBe('cy')
    const add = wrapper.findAll('button').find((b) => b.text() === 'Add another')!
    expect(add.attributes('lang')).toBeUndefined()
    const send = wrapper.findAll('button').find((b) => b.text() === 'Send')!
    expect(send.attributes('lang')).toBeUndefined()
  })
})

const twoPages: Definition = {
  format: 1,
  pages: [
    {
      id: 'p1',
      title: 'About you',
      items: [
        {
          kind: 'question',
          id: 'call',
          key: 'call',
          type: 'text.short',
          label: 'What should we call you?',
          required: true,
          dataClass: 'personal',
        },
      ],
    },
    {
      id: 'p2',
      title: 'Your answers',
      items: [
        {
          kind: 'question',
          id: 'why',
          key: 'why',
          type: 'text.long',
          label: 'Why would you like to come?',
          required: false,
          dataClass: 'internal',
        },
      ],
    },
  ],
}

/**
 * What a browser does when Enter is pressed in a text field: it submits the field's form with
 * the form's default button, its first submit button (HTML's implicit submission). happy-dom
 * does not do this on a key press, so the test does it the same way.
 */
function pressEnterIn(input: HTMLInputElement) {
  const form = input.form
  expect(form, 'the field should be in a form').not.toBeNull()
  form!.requestSubmit(form!.querySelector<HTMLButtonElement>('button[type="submit"]'))
}

describe('the form element (#211)', () => {
  it('is a real form, so Enter in a text field goes on to the next page', async () => {
    const wrapper = await fill({ definition: twoPages })
    const form = wrapper.find('form')
    expect(form.exists()).toBe(true)
    // Named by the page's heading, so it is a form landmark (Robin, #247).
    const named = form.attributes('aria-labelledby')
    expect(named).toBeTruthy()
    expect(document.getElementById(named!)).toBe(wrapper.find('h2').element)
    expect(document.getElementById(named!)?.textContent?.trim()).toBe('About you')
    // Our own checks and messages, not the browser's.
    expect((form.element as HTMLFormElement).noValidate).toBe(true)
    // Enter presses the first submit button, so that must be Continue.
    expect(form.find('button[type="submit"]').text()).toBe('Continue')

    await wrapper.find('input').setValue('Sample Fox')
    pressEnterIn(wrapper.find('input').element as HTMLInputElement)
    await flushPromises()
    expect(wrapper.find('h2').text()).toBe('Your answers')
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([{ call: 'Sample Fox' }])
  })

  it('checks the page when Enter is pressed with an answer missing, and focuses the summary without announcing it twice', async () => {
    const wrapper = await fill({ definition: twoPages })
    pressEnterIn(wrapper.find('input').element as HTMLInputElement)
    await flushPromises()
    expect(wrapper.find('h2').text()).toBe('About you')
    const summary = wrapper.find('[data-testid="error-summary"]')
    // The summary's heading, as the site's forms had it before the engine (#308).
    expect(summary.find('h2').text()).toBe('There is 1 thing to fix')
    expect(document.activeElement).toBe(summary.element)
    // Focus already takes a screen reader to it; a live alert as well reads it twice (APP-14).
    expect(summary.attributes('role')).toBeUndefined()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('has one submit button, and every other button only does its own job', async () => {
    const busy: Definition = {
      format: 1,
      pages: [
        twoPages.pages[0]!,
        {
          id: 'p2',
          title: 'Lots of controls',
          items: [
            {
              kind: 'question',
              id: 'heard',
              key: 'heard',
              type: 'choice.single',
              label: 'Where did you hear about us?',
              required: false,
              dataClass: 'internal',
              allowOther: true,
              options: [{ id: 'friend', label: 'A friend' }],
            },
            {
              kind: 'question',
              id: 'order',
              key: 'order',
              type: 'choice.ranking',
              label: 'Put these in order',
              required: false,
              dataClass: 'internal',
              options: [
                { id: 'a', label: 'Sample A' },
                { id: 'b', label: 'Sample B' },
              ],
            },
            {
              kind: 'question',
              id: 'pick',
              key: 'pick',
              type: 'choice.dropdown',
              label: 'Pick one',
              required: false,
              dataClass: 'internal',
              options: [{ id: 'x', label: 'Sample X' }],
            },
            {
              kind: 'question',
              id: 'count',
              key: 'count',
              type: 'number',
              label: 'How many?',
              required: false,
              dataClass: 'internal',
            },
            {
              kind: 'question',
              id: 'ok',
              key: 'ok',
              type: 'consent',
              label: 'I agree to a made-up thing',
              required: false,
              dataClass: 'internal',
            },
            ...grouped.pages[0]!.items,
          ],
        },
      ],
    }
    const wrapper = await fill({
      definition: busy,
      modelValue: { call: 'Sample Fox', heard: 'other', people: [{}] },
    })
    pressEnterIn(wrapper.find('input').element as HTMLInputElement)
    await flushPromises()
    expect(wrapper.find('h2').text()).toBe('Lots of controls')
    const buttons = wrapper.find('form').findAll('button')
    expect(buttons.length).toBeGreaterThan(5)
    expect(buttons.filter((b) => b.attributes('type') === 'submit').map((b) => b.text())).toEqual([
      'Send',
    ])
    // A button with no type in a form is a submit button, so each must say it is not one.
    expect(
      buttons
        .filter((b) => b.attributes('type') !== 'submit')
        .filter((b) => b.attributes('type') !== 'button')
        .map((b) => b.html()),
    ).toEqual([])

    // Back is not a submit, so it goes back without checking anything.
    await buttons.find((b) => b.text() === 'Back')!.trigger('click')
    await flushPromises()
    expect(wrapper.find('h2').text()).toBe('About you')
  })
})

// The look of the site's forms before the engine, restored round it (#308): the summary in page
// order with what to do, the hint and the error above the control, notes as notes, the ended
// pages, and an application's own frame. Made-up questions and answers only.
const threeQuestions: Definition = {
  format: 1,
  presentation: { title: 'Sample form', confirmation: 'A made-up thank you.' },
  pages: [
    {
      id: 'p1',
      title: 'About you',
      items: [
        {
          kind: 'question',
          id: 'zeta',
          key: 'zeta',
          type: 'text.short',
          label: 'First on the page',
          help: 'A made-up hint.',
          required: true,
          dataClass: 'internal',
        },
        { kind: 'content', id: 'note', text: 'A made-up note.' },
        {
          kind: 'question',
          id: 'alpha',
          key: 'alpha',
          type: 'yesno',
          label: 'Second on the page',
          help: 'Another made-up hint.',
          required: true,
          dataClass: 'internal',
        },
      ],
      routes: [
        {
          when: { left: { answer: 'alpha' }, op: 'is', right: { value: false } },
          to: { ending: 'stop' },
        },
      ],
    },
    {
      id: 'p2',
      title: 'Last page',
      items: [
        {
          kind: 'question',
          id: 'why',
          key: 'why',
          type: 'text.long',
          label: 'Why?',
          required: false,
          dataClass: 'internal',
        },
      ],
    },
  ],
  endings: [{ id: 'stop', title: 'A made-up stop', message: 'Nothing was kept.', submits: false }],
}

async function press(wrapper: Awaited<ReturnType<typeof fill>>, label: string) {
  await wrapper
    .findAll('button')
    .find((b) => b.text() === label)!
    .trigger('click')
  await flushPromises()
}

describe('the page’s frame and states (#308)', () => {
  it('lists the problems in page order, saying what to do about each', async () => {
    // The server turns down both answers, the later question first, as an issue map might.
    const server = useNuxtApp().$i18n.t('forms.issues.server')
    const wrapper = await fill({
      definition: threeQuestions,
      send: async () => ({ issues: { alpha: [{ rule: 'server' }], zeta: [{ rule: 'server' }] } }),
    })
    await wrapper.find('input').setValue('Sample Fox')
    await wrapper.findAll('[role="radio"]')[0]!.trigger('click')
    await press(wrapper, 'Continue')
    await press(wrapper, 'Send')
    const summary = wrapper.find('[data-testid="error-summary"]')
    expect(summary.find('h2').text()).toBe('There are 2 things to fix')
    expect(summary.findAll('li').map((li) => li.text().replace(/\s+/g, ' '))).toEqual([
      `First on the page: ${server}`,
      `Second on the page: ${server}`,
    ])
  })

  it('puts a question’s hint and error above its control, and ties both to it', async () => {
    const wrapper = await fill({ definition: threeQuestions })
    await press(wrapper, 'Continue')
    const input = wrapper.find('input').element
    const field = input.closest('.forms-question')!
    const hint = [...field.querySelectorAll('p')].find((p) => p.textContent === 'A made-up hint.')
    expect(hint, 'the hint is on the page').toBeDefined()
    // The hint comes before the control in the page, and both it and the error describe it.
    expect(hint!.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(describedBy(input)).toContain('A made-up hint.')
    expect(describedBy(input)).toContain('Answer this question.')

    // A grouped question: legend, then hint, then error, then its choices.
    const group = wrapper
      .findAll('fieldset')
      .find((f) => f.find('legend').text() === 'Second on the page')!
    const order = [...group.element.children].map((child) =>
      child.tagName === 'LEGEND'
        ? 'legend'
        : child.textContent === 'Another made-up hint.'
          ? 'hint'
          : child.textContent?.includes('Choose an answer.')
            ? 'error'
            : 'choices',
    )
    expect(order.slice(0, 4)).toEqual(['legend', 'hint', 'error', 'choices'])
    expect(describedBy(group.element)).toContain('Another made-up hint.')

    // The radio group inside is named by the question and described by its hint and error, so
    // a screen reader that skips the outer group's description still hears them (Robin, #313).
    const radios = group.find('[role="radiogroup"]').element
    expect(nameOf(radios)).toBe('Second on the page')
    expect(describedBy(radios)).toContain('Another made-up hint.')
    expect(describedBy(radios)).toContain('Choose an answer.')
    expect(radios.getAttribute('aria-invalid')).toBe('true')
  })

  it('draws a note in the form as a note', async () => {
    const wrapper = await fill({ definition: threeQuestions })
    const note = wrapper.find('.note')
    expect(note.text()).toBe('A made-up note.')
  })

  it('offers Back from an ending that kept nothing, with the answers still there', async () => {
    const wrapper = await fill({ definition: threeQuestions, variant: 'steps' })
    await wrapper.find('input').setValue('Sample Fox')
    await wrapper.findAll('[role="radio"]')[1]!.trigger('click')
    await press(wrapper, 'Continue')
    expect(wrapper.find('h1').text()).toBe('A made-up stop')
    expect(document.activeElement).toBe(wrapper.find('h1').element)
    await press(wrapper, 'Back')
    expect(wrapper.find('h1').text()).toBe('About you')
    expect((wrapper.find('input').element as HTMLInputElement).value).toBe('Sample Fox')
  })

  it('makes each step’s title the heading of an application, beside a list of the steps', async () => {
    const wrapper = await fill({
      definition: threeQuestions,
      variant: 'steps',
      eyebrow: 'Applying for: Sample role',
    })
    expect(wrapper.findAll('h1').map((h) => h.text())).toEqual(['About you'])
    expect(wrapper.text()).toContain('Applying for: Sample role')
    const list = wrapper.find('ol[aria-label="Application steps"]')
    expect(list.findAll('li')).toHaveLength(2)
    expect(list.find('[aria-current="step"]').text()).toContain('About you')
    expect(list.find('[aria-current="step"]').text()).toContain('Current step')
  })

  it('says it was sent with the sticker, and can start again with nothing filled in', async () => {
    const wrapper = await fill({
      definition: threeQuestions,
      variant: 'page',
      send: async () => true,
    })
    await wrapper.find('input').setValue('Sample Fox')
    await wrapper.findAll('[role="radio"]')[0]!.trigger('click')
    await press(wrapper, 'Continue')
    await press(wrapper, 'Send')
    expect(wrapper.find('.sticker').text()).toBe('Sent')
    expect(wrapper.find('h2').text()).toBe('Thank you. Your answers have been sent.')
    expect(wrapper.emitted('ended')?.at(-1)).toEqual(['sent'])
    await (wrapper.vm as unknown as { restart: () => Promise<void> }).restart()
    await flushPromises()
    expect(wrapper.find('h2').text()).toBe('About you')
    expect((wrapper.find('input').element as HTMLInputElement).value).toBe('')
  })
})

describe('a long answer (#323)', () => {
  const long: Question = {
    kind: 'question',
    id: 'why',
    key: 'why',
    type: 'text.long',
    label: 'Why?',
    help: 'A few sentences is plenty.',
    dataClass: 'free-text',
    validation: [{ rule: 'maxLength', value: 100 }],
  }
  const pause = () => new Promise((done) => setTimeout(done, 800))

  it('says its limit under the hint, and the box is described by both', async () => {
    const wrapper = await question({ question: long, modelValue: undefined })
    const description = wrapper.find('[data-slot="description"]')
    expect(description.text()).toBe('A few sentences is plenty.You can use up to 100 characters.')
    const box = wrapper.find('textarea')
    expect(box.attributes('aria-describedby')).toContain(description.attributes('id'))
    expect(box.attributes('rows')).toBe('5')
    expect(box.classes()).toContain('resize-y')
  })

  it("gives the engine's ceiling when the question sets no lower limit", async () => {
    const wrapper = await question({
      question: { ...long, help: undefined, validation: [] },
      modelValue: undefined,
    })
    expect(wrapper.find('[data-slot="description"]').text()).toBe(
      'You can use up to 5000 characters.',
    )
  })

  it('counts what is left only in the last tenth, once typing pauses', async () => {
    const wrapper = await question({ question: long, modelValue: 'a'.repeat(50) })
    const status = wrapper.find('[role="status"]')
    await pause()
    expect(status.text()).toBe('')
    await wrapper.setProps({ modelValue: 'a'.repeat(95) })
    expect(status.text()).toBe('')
    await pause()
    expect(status.text()).toBe('You have 5 characters left')
    await wrapper.setProps({ modelValue: 'a'.repeat(101) })
    await pause()
    expect(status.text()).toBe('You have 1 character too many')
    await wrapper.setProps({ modelValue: 'a'.repeat(10) })
    await nextTick()
    expect(status.text()).toBe('')
  })

  it('drops a count still waiting on its pause once the answer leaves the last tenth', async () => {
    const wrapper = await question({ question: long, modelValue: 'a'.repeat(50) })
    await wrapper.setProps({ modelValue: 'a'.repeat(95) })
    await wrapper.setProps({ modelValue: 'a'.repeat(10) })
    await pause()
    expect(wrapper.find('[role="status"]').text()).toBe('')
  })

  it('starts counting exactly at the last tenth', async () => {
    const wrapper = await question({ question: long, modelValue: 'a'.repeat(89) })
    const status = wrapper.find('[role="status"]')
    await pause()
    expect(status.text()).toBe('')
    await wrapper.setProps({ modelValue: 'a'.repeat(90) })
    await pause()
    expect(status.text()).toBe('You have 10 characters left')
  })

  it('a short answer has no limit line, but counts in its last tenth like a long one', async () => {
    const wrapper = await question({
      question: { ...long, type: 'text.short', help: undefined, validation: [] },
      modelValue: 'a'.repeat(150),
    })
    expect(wrapper.find('[data-slot="description"]').exists()).toBe(false)
    const status = wrapper.find('[role="status"]')
    await pause()
    expect(status.text()).toBe('')
    await wrapper.setProps({ modelValue: 'a'.repeat(185) })
    await pause()
    expect(status.text()).toBe('You have 15 characters left')
  })
})

describe("a page's own sent heading (#323)", () => {
  it('replaces the general one once the answers are sent', async () => {
    const wrapper = await fill({
      definition: threeQuestions,
      variant: 'page',
      send: async () => true,
      sentTitle: 'Your message is with us.',
    })
    await wrapper.find('input').setValue('Sample Fox')
    await wrapper.findAll('[role="radio"]')[0]!.trigger('click')
    await press(wrapper, 'Continue')
    await press(wrapper, 'Send')
    expect(wrapper.find('h2').text()).toBe('Your message is with us.')
  })
})

describe('the step list (#316)', () => {
  const page = (id: string, title: string, extra: object = {}) => ({
    id,
    title,
    items: [
      {
        kind: 'question' as const,
        id: `${id}q`,
        key: `${id}q`,
        type: 'yesno' as const,
        label: `A made-up question on ${title}`,
        required: true,
        dataClass: 'internal' as const,
      },
    ],
    ...extra,
  })
  // Page Two skips Three when its answer is yes.
  const routed: Definition = {
    format: 1,
    presentation: { title: 'Sample application', confirmation: 'A made-up thank you.' },
    pages: [
      page('p1', 'One'),
      page('p2', 'Two', {
        routes: [
          {
            when: { left: { answer: 'p2q' }, op: 'is', right: { value: true } },
            to: { page: 'p4' },
          },
        ],
      }),
      page('p3', 'Three'),
      page('p4', 'Four'),
    ],
  }
  const steps = (wrapper: Awaited<ReturnType<typeof fill>>) =>
    wrapper
      .find('ol[aria-label="Application steps"]')
      .findAll('li')
      .map((li) => li.find('.forms-steps__title').text())
  const current = (wrapper: Awaited<ReturnType<typeof fill>>) =>
    wrapper.find('ol [aria-current="step"] .forms-steps__title').text()
  const choose = async (wrapper: Awaited<ReturnType<typeof fill>>, answer: 0 | 1) => {
    await wrapper.findAll('[role="radio"]')[answer]!.trigger('click')
    await flushPromises()
  }

  it('changes only once the person continues, and stays the same on Back (Robin, #317)', async () => {
    const wrapper = await fill({ definition: routed, variant: 'steps' })
    await choose(wrapper, 0)
    await press(wrapper, 'Continue')
    expect(current(wrapper)).toBe('Two')
    // Choosing the answer that skips a page leaves the list as it was.
    await choose(wrapper, 0)
    expect(steps(wrapper)).toEqual(['One', 'Two', 'Three', 'Four'])
    await press(wrapper, 'Continue')
    expect(current(wrapper)).toBe('Four')
    expect(steps(wrapper)).toEqual(['One', 'Two', 'Four'])
    // Back with no answer changed keeps the list the answers give.
    await press(wrapper, 'Back')
    expect(current(wrapper)).toBe('Two')
    expect(steps(wrapper)).toEqual(['One', 'Two', 'Four'])
    // A new answer still waits for Continue.
    await choose(wrapper, 1)
    expect(steps(wrapper)).toEqual(['One', 'Two', 'Four'])
    await press(wrapper, 'Continue')
    expect(current(wrapper)).toBe('Three')
    expect(steps(wrapper)).toEqual(['One', 'Two', 'Three', 'Four'])
  })

  it('holds the "Step n of m" line of a plain form still in the same way', async () => {
    const wrapper = await fill({ definition: routed })
    const line = () => wrapper.find('.forms-fill__step').text()
    await choose(wrapper, 0)
    await press(wrapper, 'Continue')
    expect(line()).toBe('Step 2 of 4')
    await choose(wrapper, 0)
    expect(line()).toBe('Step 2 of 4')
    await press(wrapper, 'Continue')
    expect(line()).toBe('Step 3 of 3')
    await press(wrapper, 'Back')
    expect(line()).toBe('Step 2 of 3')
  })

  it('starts again from the whole list, also when the answers are bound with v-model', async () => {
    let bound: Answers = {}
    const wrapper = await fill({
      definition: routed,
      variant: 'steps',
      modelValue: bound,
      // As a parent does: the new answers come back on a later render, not at once.
      'onUpdate:modelValue': (value: Answers) => {
        bound = value
        setTimeout(() => void wrapper.setProps({ modelValue: value }))
      },
    })
    const later = () => new Promise((resolve) => setTimeout(resolve, 10))
    await choose(wrapper, 0)
    await later()
    await press(wrapper, 'Continue')
    await choose(wrapper, 0)
    await later()
    await press(wrapper, 'Continue')
    expect(steps(wrapper)).toEqual(['One', 'Two', 'Four'])
    await (wrapper.vm as unknown as { restart: () => Promise<void> }).restart()
    await later()
    await flushPromises()
    expect(bound).toEqual({})
    expect(current(wrapper)).toBe('One')
    expect(steps(wrapper)).toEqual(['One', 'Two', 'Three', 'Four'])
  })

  it('starts again from the whole list after a kept ending on the first page (Kit, #317)', async () => {
    // Page One ends the form, keeping the answers, on yes. "Send another" stays on page One.
    const kept: Definition = {
      ...routed,
      pages: [
        page('p1', 'One', {
          routes: [
            {
              when: { left: { answer: 'p1q' }, op: 'is', right: { value: true } },
              to: { ending: 'kept' },
            },
          ],
        }),
        page('p2', 'Two'),
      ],
      endings: [{ id: 'kept', title: 'A made-up kept ending', message: 'Kept.', submits: true }],
    }
    let bound: Answers = {}
    const wrapper = await fill({
      definition: kept,
      variant: 'steps',
      send: async () => true,
      modelValue: bound,
      'onUpdate:modelValue': (value: Answers) => {
        bound = value
        setTimeout(() => void wrapper.setProps({ modelValue: value }))
      },
    })
    const later = () => new Promise((resolve) => setTimeout(resolve, 10))
    await choose(wrapper, 0)
    await later()
    await press(wrapper, 'Send')
    await later()
    await (wrapper.vm as unknown as { restart: () => Promise<void> }).restart()
    await later()
    await flushPromises()
    expect(bound).toEqual({})
    expect(steps(wrapper)).toEqual(['One', 'Two'])
  })

  it('stays while an answer that ends the form is chosen, and is the same after leaving the ending', async () => {
    const wrapper = await fill({ definition: threeQuestions, variant: 'steps' })
    await wrapper.find('input').setValue('Sample Fox')
    await wrapper.findAll('[role="radio"]')[1]!.trigger('click')
    await flushPromises()
    expect(steps(wrapper)).toEqual(['About you', 'Last page'])
    await press(wrapper, 'Continue')
    expect(wrapper.find('h1').text()).toBe('A made-up stop')
    await press(wrapper, 'Back')
    expect(steps(wrapper)).toEqual(['About you', 'Last page'])
  })
})

describe('"check and send" (#310)', () => {
  const ask = (id: string, type: Question['type'], extra: Partial<Question> = {}): Question => ({
    kind: 'question',
    id,
    key: id,
    type,
    label: `Sample ${id}`,
    dataClass: 'internal',
    ...extra,
  })
  // Page One ends the form, keeping nothing, when its answer is no.
  const checked: Definition = {
    format: 1,
    presentation: {
      title: 'Sample application',
      confirmation: 'A made-up thank you.',
      submitLabel: 'Send my sample',
      review: true,
    },
    pages: [
      {
        id: 'one',
        title: 'Page one',
        items: [
          ask('adult', 'yesno', { required: true }),
          ask('colour', 'choice.single', {
            required: true,
            allowOther: true,
            options: [
              { id: 'red', label: 'Sample red' },
              { id: 'blue', label: 'Sample blue' },
            ],
          }),
        ],
        routes: [
          {
            when: { left: { answer: 'adult' }, op: 'is', right: { value: false } },
            to: { ending: 'stop' },
          },
        ],
      },
      {
        id: 'two',
        title: 'Page two',
        items: [ask('agree', 'consent', { required: true }), ask('more', 'text.long')],
      },
    ],
    endings: [
      { id: 'stop', title: 'A made-up stop', message: 'Nothing was kept.', submits: false },
    ],
  }
  type Filled = Awaited<ReturnType<typeof fill>>
  const continueOn = (wrapper: Filled) => press(wrapper, 'Continue')
  /** Yes, then the colour: 0 for red, 2 for "Something else". */
  const answerPageOne = async (wrapper: Filled, colour: 0 | 2) => {
    await wrapper.findAll('[role="radio"]')[0]!.trigger('click')
    await wrapper.findAll('[role="radio"]')[2 + colour]!.trigger('click')
    await flushPromises()
  }
  const tick = async (wrapper: Filled) => {
    await wrapper.find('[role="checkbox"]').trigger('click')
    await flushPromises()
  }
  const toReview = async (wrapper: Filled) => {
    await answerPageOne(wrapper, 2)
    await wrapper.find('input').setValue('Sample Group')
    await continueOn(wrapper)
    await tick(wrapper)
    await continueOn(wrapper)
  }

  it('comes after the last page only when the form asks for it', async () => {
    const without = await fill({
      definition: { ...checked, presentation: { ...checked.presentation, review: false } },
    })
    await answerPageOne(without, 0)
    await continueOn(without)
    expect(without.find('form button[type="submit"]').text()).toBe('Send my sample')

    const wrapper = await fill({ definition: checked })
    await answerPageOne(wrapper, 0)
    await continueOn(wrapper)
    // The last page goes on to the check, so its button is Continue, not Send.
    expect(wrapper.find('form button[type="submit"]').text()).toBe('Continue')
    await tick(wrapper)
    await continueOn(wrapper)
    expect(wrapper.find('h2').text()).toBe('Check and send')
    expect(document.activeElement).toBe(wrapper.find('h2').element)
    expect(wrapper.find('form button[type="submit"]').text()).toBe('Send my sample')
  })

  it('reads every answer back as words, with "Not answered" for a skipped one', async () => {
    const wrapper = await fill({ definition: checked })
    await toReview(wrapper)
    const sections = wrapper.findAll('section.forms-check')
    expect(sections.map((s) => s.find('h2').text())).toEqual(['Page one', 'Page two'])
    const pairs = (index: number) => {
      const dl = sections[index]!.find('dl')
      const dds = dl.findAll('dd').map((d) => d.text())
      return dl.findAll('dt').map((dt, i) => [dt.text(), dds[i]])
    }
    // Yes as a word, and the words given for "Something else", not the option's id.
    expect(pairs(0)).toEqual([
      ['Sample adult', 'Yes'],
      ['Sample colour', 'Sample Group'],
    ])
    expect(pairs(1)).toEqual([
      ['Sample agree', 'Confirmed'],
      ['Sample more', 'Not answered'],
    ])
  })

  it('names a chosen option by its label, not its id', async () => {
    const wrapper = await fill({ definition: checked })
    await answerPageOne(wrapper, 0)
    await continueOn(wrapper)
    await tick(wrapper)
    await continueOn(wrapper)
    expect(wrapper.find('section.forms-check dl').findAll('dd')[1]!.text()).toBe('Sample red')
  })

  it('has a Change button per page that says what it changes and goes back to that page', async () => {
    const wrapper = await fill({ definition: checked, variant: 'steps' })
    await toReview(wrapper)
    const change = wrapper.findAll('.forms-check__change')
    // Its name, heard in place of the visible "Change", says which page it changes.
    expect(change.map((c) => c.find('.sr-only').text().replace(/\s+/g, ' '))).toEqual([
      'Change your answers: Page one',
      'Change your answers: Page two',
    ])
    expect(change[0]!.find('[aria-hidden="true"]').text()).toBe('Change')
    expect(change[0]!.attributes('type')).toBe('button')
    await change[0]!.trigger('click')
    await flushPromises()
    expect(wrapper.find('h1').text()).toBe('Page one')
    expect(document.activeElement).toBe(wrapper.find('h1').element)
    // Straight back to the check, not through every later page again (B25).
    expect(wrapper.find('form button[type="submit"]').text()).toBe(
      'Save and go back to check your answers',
    )
    await press(wrapper, 'Save and go back to check your answers')
    expect(wrapper.find('h1').text()).toBe('Check and send')
    expect(document.activeElement).toBe(wrapper.find('h1').element)
  })

  it('after a change, goes through a page the change opened before going back to the check (B25)', async () => {
    // Page one skips page two when the answer is yes.
    const skipping: Definition = {
      format: 1,
      presentation: { review: true },
      pages: [
        {
          id: 'one',
          title: 'Page one',
          items: [ask('skip', 'yesno', { required: true })],
          routes: [
            {
              when: { left: { answer: 'skip' }, op: 'is', right: { value: true } },
              to: { page: 'three' },
            },
          ],
        },
        { id: 'two', title: 'Page two', items: [ask('extra', 'text.short', { required: true })] },
        { id: 'three', title: 'Page three', items: [ask('last', 'text.short')] },
      ],
    }
    const wrapper = await fill({ definition: skipping, variant: 'steps' })
    await wrapper.findAll('[role="radio"]')[0]!.trigger('click')
    await continueOn(wrapper)
    expect(wrapper.find('h1').text()).toBe('Page three')
    await continueOn(wrapper)
    expect(wrapper.find('h1').text()).toBe('Check and send')

    await wrapper.findAll('.forms-check__change')[0]!.trigger('click')
    await flushPromises()
    // No now, so page two is on the route and hasn't been answered: Continue goes there first.
    await wrapper.findAll('[role="radio"]')[1]!.trigger('click')
    await flushPromises()
    expect(wrapper.find('form button[type="submit"]').text()).toBe('Continue')
    await continueOn(wrapper)
    expect(wrapper.find('h1').text()).toBe('Page two')
    await wrapper.find('input').setValue('Sample answer')
    // Page three was filled in already, so from here it is straight back to the check.
    await press(wrapper, 'Save and go back to check your answers')
    expect(wrapper.find('h1').text()).toBe('Check and send')
  })

  it('after a change that ends the form without sending, goes on to that ending', async () => {
    const wrapper = await fill({ definition: checked, variant: 'steps' })
    await toReview(wrapper)
    await wrapper.findAll('.forms-check__change')[0]!.trigger('click')
    await flushPromises()
    await wrapper.findAll('[role="radio"]')[1]!.trigger('click')
    await flushPromises()
    expect(wrapper.find('form button[type="submit"]').text()).toBe('Continue')
    await continueOn(wrapper)
    expect(wrapper.find('h1').text()).toBe('A made-up stop')
  })

  it('goes back to the page an answer the server turned down is on, from the check (Kit, #331)', async () => {
    const server = useNuxtApp().$i18n.t('forms.issues.server')
    const wrapper = await fill({
      definition: checked,
      variant: 'steps',
      send: async () => ({ issues: { colour: [{ rule: 'server' }] } }),
    })
    await toReview(wrapper)
    await press(wrapper, 'Send my sample')
    expect(wrapper.find('section.forms-check').exists()).toBe(false)
    expect(wrapper.find('h1').text()).toBe('Page one')
    expect(wrapper.find('ol [aria-current="step"] .forms-steps__title').text()).toBe('Page one')
    // The summary takes focus, as for any refusal, and the message sits against the question.
    const summary = wrapper.find('[data-testid="error-summary"]')
    expect(document.activeElement).toBe(summary.element)
    expect(summary.text()).toContain(`Sample colour: ${server}`)
    expect(wrapper.find('#answer-colour').text()).toContain(server)
  })

  it('goes Back to the last page', async () => {
    const wrapper = await fill({ definition: checked })
    await toReview(wrapper)
    await press(wrapper, 'Back')
    expect(wrapper.find('h2').text()).toBe('Page two')
  })

  it('sends from the check, with the send problem and spam check slots there only', async () => {
    const sent: Answers[] = []
    const wrapper = await mountSuspended(FormsFill, {
      props: {
        definition: checked,
        context: { today: '2026-12-15', guest: true },
        send: async (answers: Answers) => {
          sent.push(answers)
          return true
        },
      },
      slots: {
        'before-send': () => 'A made-up send problem',
        'after-send': () => 'A made-up spam check',
      },
      attachTo: document.body,
    })
    wrappers.push(wrapper)
    expect(wrapper.text()).not.toContain('A made-up spam check')
    await toReview(wrapper)
    expect(wrapper.text()).toContain('A made-up send problem')
    expect(wrapper.text()).toContain('A made-up spam check')
    expect(sent).toHaveLength(0)
    await press(wrapper, 'Send my sample')
    expect(sent).toEqual([
      { adult: true, colour: 'other', 'colour:other': 'Sample Group', agree: true },
    ])
    expect(wrapper.find('h2').text()).toBe('Thank you. Your answers have been sent.')
  })

  it('is skipped by a route to an ending that keeps nothing', async () => {
    const wrapper = await fill({ definition: checked, variant: 'steps' })
    await wrapper.findAll('[role="radio"]')[1]!.trigger('click')
    await wrapper.findAll('[role="radio"]')[2]!.trigger('click')
    await continueOn(wrapper)
    expect(wrapper.find('h1').text()).toBe('A made-up stop')
    expect(wrapper.text()).not.toContain('Check and send')
  })

  const titles = (wrapper: Filled) =>
    wrapper
      .find('ol[aria-label="Application steps"]')
      .findAll('.forms-steps__title')
      .map((t) => t.text())

  it('is the last step on the step list, marked current while checking', async () => {
    const wrapper = await fill({ definition: checked, variant: 'steps', textLang: 'cy' })
    expect(titles(wrapper)).toEqual(['Page one', 'Page two', 'Check and send'])
    // Our own step's title is in the site's language, not the form's.
    const ours = wrapper.findAll('.forms-steps__title')[2]!
    expect(ours.attributes('lang')).toBeUndefined()
    await toReview(wrapper)
    expect(wrapper.find('ol [aria-current="step"] .forms-steps__title').text()).toBe(
      'Check and send',
    )
    expect(wrapper.find('.forms-steps__label').text()).toBe('Step 3 of 3: Check and send')
  })

  it('keeps the steady step list: an answer that ends the form waits for Continue (#317)', async () => {
    const wrapper = await fill({ definition: checked, variant: 'steps' })
    await wrapper.findAll('[role="radio"]')[1]!.trigger('click')
    await flushPromises()
    expect(titles(wrapper)).toEqual(['Page one', 'Page two', 'Check and send'])
  })

  it('counts the check in a plain form\'s "Step n of m" line', async () => {
    const wrapper = await fill({ definition: checked })
    expect(wrapper.find('.forms-fill__step').text()).toBe('Step 1 of 3')
    await toReview(wrapper)
    expect(wrapper.find('.forms-fill__step').text()).toBe('Step 3 of 3')
  })
})

describe('a question with a link and its own required message (#310)', () => {
  const consent: Question = {
    kind: 'question',
    id: 'rules',
    key: 'rules',
    type: 'consent',
    label: 'I have read the sample rules.',
    help: 'A made-up hint.',
    required: true,
    dataClass: 'internal',
    link: { href: 'https://www.example.org/rules', label: 'Read the sample rules' },
    requiredMessage: 'Tick the box to carry on, or go back if a sample rule applies.',
  }

  it('opens the link in a new tab, saying so, in the author’s language', async () => {
    const wrapper = await question({ question: consent, textLang: 'cy' })
    const link = wrapper.find('a')
    expect(link.attributes('href')).toBe('https://www.example.org/rules')
    expect(link.attributes('target')).toBe('_blank')
    expect(link.attributes('rel')).toBe('noopener noreferrer')
    expect(link.text()).toBe('Read the sample rules (opens in a new tab)')
    expect(link.find('span[lang="cy"]').text()).toBe('Read the sample rules')
  })

  it('puts the link above the tick-box tile, outside its label, as before the engine (Robin, #159)', async () => {
    const wrapper = await question({ question: consent })
    const link = wrapper.find('a').element
    const box = wrapper.find('[role="checkbox"]').element
    // Before the box in reading order, so the rules can be read before ticking.
    expect(link.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(link.closest('label')).toBeNull()
    // The tile holds the statement and its hint, not the link.
    const labels = wrapper.findAll('label').map((l) => l.text())
    expect(labels.join(' ')).toContain('I have read the sample rules.')
    expect(labels.join(' ')).not.toContain('Read the sample rules')
    expect(wrapper.text()).toContain('A made-up hint.')
  })

  it('never makes a link of an address that is not https', async () => {
    const wrapper = await question({
      question: { ...consent, link: { href: 'javascript:alert(1)', label: 'Sample' } },
    })
    expect(wrapper.find('a').exists()).toBe(false)
  })

  it("says the author's message when it is left empty, in the author's language", async () => {
    const wrapper = await fill({
      definition: { format: 1, pages: [{ id: 'p', title: 'Sample page', items: [consent] }] },
      textLang: 'cy',
    })
    await press(wrapper, 'Send')
    const message = 'Tick the box to carry on, or go back if a sample rule applies.'
    expect(wrapper.find('[data-testid="error-summary"]').text()).toContain(message)
    const shown = wrapper.findAll('[lang="cy"]').filter((e) => e.text() === message)
    expect(shown.length).toBeGreaterThan(0)
  })
})

describe('a consent question with a heading (#310, #312)', () => {
  // TODO(#312): drop the cast once #312 adds `heading` to Question.
  const headed = {
    kind: 'question',
    id: 'rules',
    key: 'rules',
    type: 'consent',
    heading: 'Sample rules',
    label: 'I have read the sample rules.',
    help: 'A made-up hint.',
    required: true,
    dataClass: 'internal',
    link: { href: 'https://www.example.org/rules', label: 'Read the sample rules' },
  } as Question & { heading: string }

  it('is a group named by its heading, then the link, then the box with its statement and hint', async () => {
    const wrapper = await question({ question: headed, required: true, textLang: 'cy' })
    const group = wrapper.find('fieldset')
    expect(group.find('legend').text()).toBe('Sample rules')
    expect(group.find('legend span').attributes('lang')).toBe('cy')
    const link = group.find('a').element
    const box = group.find('[role="checkbox"]').element
    expect(link.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(link.closest('label')).toBeNull()
    expect(group.find('label').text()).toContain('I have read the sample rules.')
    // Required, which the box says to screen readers. Nothing is drawn for it: only optional
    // questions are marked (B26).
    expect(group.find('[role="checkbox"]').attributes('aria-required')).toBe('true')
    expect(group.find('[data-slot="label"]').classes()).toContain('after:content-none')
    expect(group.text()).not.toContain('(optional)')
    // The hint stays in the tile, under the statement, and isn't drawn twice.
    expect(wrapper.findAll('.forms-question__hint')).toHaveLength(0)
    expect(wrapper.text().split('A made-up hint.')).toHaveLength(2)
  })

  it('ties its error to the group', async () => {
    const wrapper = await question({
      question: headed,
      required: true,
      issues: [{ rule: 'required', message: 'Tick the box to carry on.' }],
    })
    const describedBy = wrapper.find('fieldset').attributes('aria-describedby') ?? ''
    expect(document.getElementById(describedBy)?.textContent).toContain('Tick the box to carry on.')
  })

  it('without a heading, keeps the box on its own as before', async () => {
    const { heading: _, ...plain } = headed
    const wrapper = await question({ question: plain as Question, required: true })
    expect(wrapper.find('fieldset').exists()).toBe(false)
    expect(wrapper.find('legend').exists()).toBe(false)
    expect(wrapper.find('[role="checkbox"]').attributes('aria-required')).toBe('true')
    expect(wrapper.find('[data-slot="label"]').classes()).toContain('after:content-none')
  })

  it('names the answer by its heading on the check step, or by its label without one', async () => {
    const page = (q: Question): Definition => ({
      format: 1,
      presentation: { review: true },
      pages: [{ id: 'p', title: 'Sample page', items: [q] }],
    })
    const name = async (q: Question) => {
      const wrapper = await fill({ definition: page(q) })
      await wrapper.find('[role="checkbox"]').trigger('click')
      await flushPromises()
      await press(wrapper, 'Continue')
      return wrapper.find('section.forms-check dt').text()
    }
    expect(await name(headed)).toBe('Sample rules')
    const { heading: _, ...plain } = headed
    expect(await name(plain as Question)).toBe('I have read the sample rules.')
  })
})

// Smoothing out filling in forms: made-up questions and answers only.
describe('what a question tells the browser and screen readers', () => {
  const ask = (type: Question['type'], extra: Partial<Question> = {}): Question => ({
    kind: 'question',
    id: 'sample',
    key: 'sample',
    type,
    label: 'A made-up question',
    dataClass: 'internal',
    ...extra,
  })

  it('says a radio group is required, and only when it is', async () => {
    const needed = await question({ question: scale, required: true })
    expect(needed.find('[role="radiogroup"]').attributes('aria-required')).toBe('true')
    const optional = await question({ question: { ...scale, id: 'other-scale' } })
    expect(optional.find('[role="radiogroup"]').attributes('aria-required')).not.toBe('true')
  })

  it('marks an optional question "(optional)" and a required one not at all (B26)', async () => {
    const optional = await question({ question: ask('text.short') })
    expect(optional.find('label').text()).toBe('A made-up question (optional)')
    expect(optional.find('input').attributes('aria-required')).toBeUndefined()
    const needed = await question({ question: ask('text.short', { id: 'needed' }), required: true })
    expect(needed.find('label').text()).toBe('A made-up question')
    // No asterisk either: the control says it is required instead.
    expect(needed.find('label').classes().join(' ')).not.toContain('after:content')
    expect(needed.find('input').attributes('aria-required')).toBe('true')
    // A group's legend works the same way, and the "(optional)" is part of its radios' name.
    const scaleOptional = await question({ question: { ...scale, id: 'optional-scale' } })
    expect(scaleOptional.find('legend').text()).toBe(`${scale.label} (optional)`)
    const labelledBy = scaleOptional.find('[role="radiogroup"]').attributes('aria-labelledby')!
    expect(document.getElementById(labelledBy)?.textContent).toBe(`${scale.label} (optional)`)
    const scaleNeeded = await question({ question: scale, required: true })
    expect(scaleNeeded.find('legend').text()).toBe(scale.label)
  })

  it('says other single answers are required to screen readers', async () => {
    for (const type of ['text.long', 'email', 'phone', 'url', 'number', 'money'] as const) {
      const wrapper = await question({
        question: ask(type, { id: `sample-${type}` }),
        required: true,
      })
      const control = wrapper.find('input, textarea')
      expect(control.attributes('aria-required'), type).toBe('true')
    }
  })

  it('keeps spellcheck and capitals off an email address', async () => {
    const input = (await question({ question: ask('email') })).find('input')
    expect(input.attributes('spellcheck')).toBe('false')
    expect(input.attributes('autocapitalize')).toBe('none')
  })

  it('gives a name capitals and no spellcheck, and leaves other short answers alone', async () => {
    const name = (await question({ question: ask('text.short', { autocomplete: 'name' }) })).find(
      'input',
    )
    expect(name.attributes('spellcheck')).toBe('false')
    expect(name.attributes('autocapitalize')).toBe('words')
    // A community name may be lower case on purpose: no spellcheck, but no capitals forced.
    const nickname = (
      await question({ question: ask('text.short', { autocomplete: 'nickname' }) })
    ).find('input')
    expect(nickname.attributes('spellcheck')).toBe('false')
    expect(nickname.attributes('autocapitalize')).toBeUndefined()
    const plain = (await question({ question: ask('text.short') })).find('input')
    expect(plain.attributes('spellcheck')).toBeUndefined()
    expect(plain.attributes('autocapitalize')).toBeUndefined()
  })

  it('writes a postcode in capitals, without spellcheck', async () => {
    const wrapper = await question({ question: ask('address') })
    const postcode = wrapper.find('input[autocomplete="postal-code"]')
    expect(postcode.attributes('autocapitalize')).toBe('characters')
    expect(postcode.attributes('spellcheck')).toBe('false')
  })

  it('has no penny-at-a-time buttons on an amount of money', async () => {
    const wrapper = await question({ question: ask('money') })
    expect(wrapper.find('[data-slot="increment"]').exists()).toBe(false)
    expect(wrapper.find('[data-slot="decrement"]').exists()).toBe(false)
    expect(wrapper.find('input').attributes('inputmode')).toBe('decimal')
  })

  it('counts what is left in the "Something else" box in its last tenth', async () => {
    const choice = ask('choice.single', {
      allowOther: true,
      options: [{ id: 'friend', label: 'A friend' }],
    })
    const wrapper = await question({
      question: choice,
      modelValue: 'other',
      other: 'a'.repeat(400),
    })
    const status = wrapper.find('[role="status"]')
    await wrapper.setProps({ other: 'a'.repeat(460) })
    await new Promise((done) => setTimeout(done, 800))
    expect(status.text()).toBe('You have 40 characters left')
  })
})

describe('a repeating group at its most', () => {
  it('says why there is no "Add another"', async () => {
    const most: Definition = {
      ...grouped,
      pages: [
        {
          ...grouped.pages[0]!,
          items: [{ ...(grouped.pages[0]!.items[0] as Extract<Item, { kind: 'group' }>), max: 2 }],
        },
      ],
    }
    const wrapper = await fill({ definition: most, modelValue: { people: [{}, {}] } })
    expect(wrapper.findAll('button').some((b) => b.text() === 'Add another')).toBe(false)
    expect(wrapper.text()).toContain("You've added the most you can (2).")
  })
})

describe('sending', () => {
  const answerFirstPage = async (wrapper: Awaited<ReturnType<typeof fill>>) => {
    await wrapper.find('input').setValue('Sample Fox')
    await wrapper.findAll('[role="radio"]')[0]!.trigger('click')
    await press(wrapper, 'Continue')
  }

  it('turns Back off and says it is sending until the answers are in', async () => {
    let done: (kept: boolean) => void = () => {}
    const wrapper = await fill({
      definition: threeQuestions,
      send: () => new Promise<boolean>((resolve) => (done = resolve)),
    })
    await answerFirstPage(wrapper)
    await wrapper.find('form').trigger('submit')
    await nextTick()
    const back = wrapper.findAll('button').find((b) => b.text() === 'Back')!
    expect(back.attributes('disabled')).toBeDefined()
    expect(wrapper.find('button[type="submit"]').text()).toBe('Sending')
    done(false)
    await flushPromises()
    expect(wrapper.find('h2').text()).toBe('Last page')
    expect(
      wrapper
        .findAll('button')
        .find((b) => b.text() === 'Back')!
        .attributes('disabled'),
    ).toBeUndefined()
  })

  it("uses our words for the rule the server named, with the question's own limit", async () => {
    const limited: Definition = {
      ...threeQuestions,
      pages: [
        {
          ...threeQuestions.pages[0]!,
          items: threeQuestions.pages[0]!.items.map((item) =>
            item.id === 'zeta' ? { ...item, validation: [{ rule: 'maxLength', value: 60 }] } : item,
          ) as Item[],
        },
        threeQuestions.pages[1]!,
      ],
    }
    const wrapper = await fill({
      definition: limited,
      send: async () => ({ issues: { zeta: [{ rule: 'maxLength' }] } }),
    })
    await answerFirstPage(wrapper)
    await press(wrapper, 'Send')
    expect(wrapper.find('[data-testid="error-summary"]').text()).toContain(
      'First on the page: Keep it to 60 characters or fewer.',
    )
  })

  it('says when the server turned down answers no page asks for', async () => {
    const wrapper = await fill({
      definition: threeQuestions,
      send: async () => ({ issues: { nowhere: [{ rule: 'required' }] } }),
    })
    await answerFirstPage(wrapper)
    await press(wrapper, 'Send')
    expect(wrapper.emitted('unplaced')).toHaveLength(1)
    expect(wrapper.find('h2').text()).toBe('Last page')
  })

  it('reads the sent message once: its heading takes focus, and it is not a live region too', async () => {
    const wrapper = await fill({ definition: threeQuestions, send: async () => true })
    await answerFirstPage(wrapper)
    await press(wrapper, 'Send')
    const ended = wrapper.find('.forms-ended')
    expect(ended.attributes('role')).toBeUndefined()
    expect(document.activeElement).toBe(ended.find('h2').element)
  })
})

describe('the step list after going Back', () => {
  const page = (id: string, title: string) => ({
    id,
    title,
    items: [
      {
        kind: 'question' as const,
        id: `${id}q`,
        key: `${id}q`,
        type: 'yesno' as const,
        label: `A made-up question on ${title}`,
        required: true,
        dataClass: 'internal' as const,
      },
    ],
  })
  const three: Definition = {
    format: 1,
    pages: [page('p1', 'One'), page('p2', 'Two'), page('p3', 'Three')],
  }

  it('keeps the steps already filled in as done', async () => {
    const wrapper = await fill({ definition: three, variant: 'steps' })
    for (let i = 0; i < 2; i++) {
      await wrapper.findAll('[role="radio"]')[0]!.trigger('click')
      await press(wrapper, 'Continue')
    }
    await press(wrapper, 'Back')
    await press(wrapper, 'Back')
    const states = wrapper
      .find('ol[aria-label="Application steps"]')
      .findAll('.forms-steps__status')
      .map((s) => s.text())
    expect(states).toEqual(['Current step', 'Done', 'Not started'])
  })
})
