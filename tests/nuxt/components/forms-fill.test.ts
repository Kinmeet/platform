import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import FormsFill from '../../../app/components/forms/FormsFill.vue'
import FormsFillQuestion from '../../../app/components/forms/FormsFillQuestion.vue'
import type { Definition, Question } from '../../../shared/forms/engine'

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
    expect(group.attributes('aria-invalid')).toBe('true')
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
    expect(error).toContain('Answer this question.')
  })

  it('gives the number chosen', async () => {
    const wrapper = await question({ question: scale })
    await wrapper.findAll('[role="radio"]')[3]!.trigger('click')
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([4])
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
    expect(label.text()).toBe('Please tell us what')
    const input = wrapper.find('input[aria-labelledby]')
    expect(input.attributes('placeholder')).toBeUndefined()
    const name = (input.attributes('aria-labelledby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent?.trim())
      .join(' ')
    expect(name).toBe('Please tell us what Where did you hear about us?')
  })
})

describe('an address question', () => {
  it('groups its parts under the question', async () => {
    const wrapper = await question({
      question: {
        kind: 'question',
        id: 'home',
        key: 'home',
        type: 'address',
        label: 'Group address',
        required: false,
        dataClass: 'personal',
      } satisfies Question,
    })
    const group = wrapper.find('fieldset')
    expect(group.find('legend').text()).toBe('Group address')
    expect(group.findAll('input')).toHaveLength(5)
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
    expect(summary.findAll('li').map((li) => li.text().replace(/\s+/g, ' '))).toEqual([
      'Entry 1: Enw',
      'Entry 2: Enw',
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
    expect(summary.text()).toContain('One answer on this page needs a look.')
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
