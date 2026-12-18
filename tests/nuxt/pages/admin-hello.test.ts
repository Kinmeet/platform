import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { clearNuxtData, useRouter, useState } from '#imports'
import axe from 'axe-core'
import { defineEventHandler, getQuery, readBody, setResponseStatus } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Hello from '../../../app/pages/admin/hello.vue'
import { sayHello } from '../../../shared/forms/seeds/say-hello'
import type { Definition } from '../../../shared/forms/engine'

// Say hello with one more made-up question, to show an answer besides the name and message.
const withExtra: Definition = structuredClone(sayHello)
withExtra.pages[0]!.items.push({
  kind: 'question',
  id: 'extra',
  key: 'extra',
  type: 'text.short',
  label: 'A made-up extra question',
  dataClass: 'personal',
})
// A choice with "Other", an address and a file, for how extra answers are shown (D5).
withExtra.pages[0]!.items.push(
  {
    kind: 'question',
    id: 'group',
    key: 'group',
    type: 'choice.single',
    label: 'A made-up group question',
    dataClass: 'personal',
    options: [{ id: 'opt-park', label: 'Sample Park Group' }],
    allowOther: true,
  },
  {
    kind: 'question',
    id: 'where',
    key: 'where',
    type: 'address',
    label: 'A made-up address question',
    dataClass: 'personal',
  },
  {
    kind: 'question',
    id: 'photo',
    key: 'photo',
    type: 'file',
    label: 'A made-up file question',
    dataClass: 'personal',
  },
)

// The say hello page (the founder's choice of 16 December 2026): the tiles, the list and the
// conversation, against made-up routes. Made-up names and messages only.
const FORM = '00000000-0000-4000-8000-00000000b001'
const OTTER = '00000000-0000-4000-8000-00000000b101'
const HERON = '00000000-0000-4000-8000-00000000b102'
const DAY = 24 * 60 * 60
const now = () => Math.floor(Date.now() / 1000)

let refusal: { status: number; error: string } | null
let can: Record<string, boolean>
let overview: Record<string, unknown> | null
let setup: string | null
let asked: Record<string, unknown>[]
let posted: { path: string; body: unknown }[]
let wrappers: { unmount: () => void }[] = []
let answers: Record<string, unknown>
let sending: 'live' | 'capture' | null
let mail: Record<string, unknown>[]
let replyRefusal: string | null

const message = (id: string, callName: string, days: number, replied: number | null) => ({
  id,
  callName,
  preview: `A made-up message from ${callName}.`,
  receivedAt: now() - days * DAY,
  repliedAt: replied === null ? null : now() - replied * DAY,
  deleteAfter: now() + 300 * DAY,
})

beforeEach(() => {
  clearNuxtData('admin:hello')
  // Unsent replies are kept for the whole visit, so each test starts with none.
  useState<Record<string, string>>('admin:hello-drafts').value = {}
  answers = { call_name: 'Sample Otter', message: 'Is there a meet\nnear the coast?' }
  refusal = null
  sending = null
  mail = []
  replyRefusal = null
  setup = null
  asked = []
  posted = []
  can = { reply: true, delete: true, handOver: true, changeForm: true, openClose: true }
  overview = {
    waiting: 1,
    kept: 2,
    repliedTotal: 7,
    oldestWaiting: now() - 9 * DAY,
    nextDeletion: { at: now() + 20 * DAY, soon: 1 },
    show: 'waiting',
    messages: [message(OTTER, 'Sample Otter', 9, null)],
    more: false,
  }
})
afterEach(() => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers = []
})

registerEndpoint('/api/admin/hello', {
  method: 'GET',
  handler: defineEventHandler((event) => {
    asked.push(getQuery(event))
    if (refusal) {
      setResponseStatus(event, refusal.status)
      return { ok: false, error: refusal.error }
    }
    return {
      ok: true,
      forms: overview ? [{ id: FORM, slug: 'hello', status: 'open', liveVersion: 2 }] : [],
      form: overview ? FORM : null,
      overview,
      setup,
      sending,
      can,
    }
  }),
})
registerEndpoint(`/api/admin/f/${FORM}/responses/${OTTER}`, {
  method: 'GET',
  handler: defineEventHandler(() => ({
    ok: true,
    response: {
      id: OTTER,
      receivedAt: now() - 9 * DAY,
      address: 'sample.otter@example.org',
      answers,
      moves: [],
    },
    version: { number: 2, definition: withExtra },
    mail,
  })),
})
registerEndpoint(`/api/admin/f/${FORM}/responses/${OTTER}/reply`, {
  method: 'POST',
  handler: defineEventHandler(async (event) => {
    const body = (await readBody(event)) as { text: string }
    posted.push({ path: 'reply', body })
    if (replyRefusal) {
      setResponseStatus(event, 502)
      return { ok: false, error: replyRefusal }
    }
    mail = [
      ...mail,
      { id: `m${mail.length}`, direction: 'out', text: body.text, at: now(), byYou: true },
    ]
    return { ok: true, id: 'm', captured: sending === 'capture' }
  }),
})
registerEndpoint(`/api/admin/f/${FORM}/responses/${HERON}`, {
  method: 'GET',
  handler: defineEventHandler(() => ({
    ok: true,
    response: {
      id: HERON,
      receivedAt: now() - 2 * DAY,
      address: 'sample.heron@example.org',
      answers: { call_name: 'Sample Heron', message: 'A made-up question about meets.' },
      moves: [],
    },
    version: { number: 2, definition: withExtra },
    mail: [],
  })),
})
for (const path of ['event', 'safeguarding', 'delete'])
  registerEndpoint(`/api/admin/f/${FORM}/responses/${OTTER}/${path}`, {
    method: 'POST',
    handler: defineEventHandler(async (event) => {
      posted.push({ path, body: await readBody(event).catch(() => undefined) })
      if (path === 'delete') {
        setResponseStatus(event, 403)
        return { ok: false, error: 'step_up_required' }
      }
      return { ok: true }
    }),
  })

async function mount(route = '/admin/hello') {
  const wrapper = await mountSuspended(Hello, { route, attachTo: document.body })
  wrappers.push(wrapper)
  await flushPromises()
  return wrapper
}

async function expectNoAxeViolations(element: Element) {
  const results = await axe.run(element, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    // happy-dom has no layout, so contrast is checked in the signed-in browser scan instead.
    rules: { 'color-contrast': { enabled: false } },
  })
  expect(results.violations.map((v) => ({ rule: v.id, targets: v.nodes.length }))).toEqual([])
}

describe('say hello messages', () => {
  it('shows who is waiting against the week we promise, the replied total and the next deletion', async () => {
    const wrapper = await mount()
    expect(wrapper.find('h1').text()).toBe('Say hello messages')
    const text = wrapper.text()
    expect(text).toContain('The oldest has waited 9 days, past the week we promise.')
    expect(text).toContain('Replied7')
    expect(text).toContain('1 is still kept.')
    expect(text).toContain('1 message is due in the next 30 days.')
    const row = wrapper.find('tbody tr')
    expect(row.text()).toContain('Sample Otter')
    expect(row.text()).toContain('Waiting 9 days')
    expect(row.find('button').attributes('aria-label')).toBe(
      'Open the conversation with Sample Otter',
    )
    await expectNoAxeViolations(wrapper.element as Element)
  })

  it('names the list it shows in the address, and marks the tab as current', async () => {
    const wrapper = await mount('/admin/hello?show=replied')
    expect(asked.at(-1)).toMatchObject({ show: 'replied' })
    // One "show only…" style across the admin lists (D30), as links here, so each choice can
    // open in a new tab (Robin, #434): the chosen one is the current page.
    const choices = wrapper.findAll('[role="group"] a')
    expect(choices.map((a) => a.text().replace(/\s+/g, ' '))).toEqual([
      '1 Waiting',
      '1 Replied',
      '2 All',
    ])
    const current = choices.filter((a) => a.attributes('aria-current') === 'page')
    expect(current.map((a) => a.text())).toEqual([expect.stringContaining('Replied')])
    expect(choices.find((a) => a.text().includes('All'))?.attributes('href')).toBe(
      '/admin/hello?show=all',
    )
  })

  it('says when everyone has had a reply', async () => {
    overview = { ...overview!, waiting: 0, oldestWaiting: null, messages: [] }
    const wrapper = await mount()
    expect(wrapper.text()).toContain('Everyone has had a reply.')
    expect(wrapper.find('table').exists()).toBe(false)
  })

  it('offers only the actions the person may take', async () => {
    can = { reply: true, delete: false, handOver: true, changeForm: false, openClose: false }
    const wrapper = await mount()
    expect(wrapper.text()).not.toContain('Change the form')
    expect(wrapper.text()).not.toContain('Close the form for now')
  })

  it('asks before closing the form, and closes it', async () => {
    let status: unknown
    registerEndpoint(`/api/admin/f/${FORM}/status`, {
      method: 'POST',
      handler: defineEventHandler(async (event) => {
        status = await readBody(event)
        return { ok: true }
      }),
    })
    const wrapper = await mount()
    const close = wrapper.findAll('button').find((b) => b.text() === 'Close the form for now')!
    await close.trigger('click')
    expect(wrapper.text()).toContain('People who visit it will be asked to try again later.')
    expect(status).toBeUndefined()
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Close it')!
      .trigger('click')
    await flushPromises()
    expect(status).toEqual({ status: 'closed' })
  })

  it('opens a message as a conversation and marks it replied', async () => {
    const wrapper = await mount(`/admin/hello?message=${OTTER}`)
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain('Is there a meet\nnear the coast?'),
    )
    const dialog = document.querySelector('[role="dialog"]')!
    expect(dialog.textContent).toContain('sample.otter@example.org')
    expect(dialog.textContent).toContain('Waiting for a reply')
    const mark = Array.from(dialog.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Mark as replied',
    )!
    mark.click()
    await vi.waitFor(() => expect(posted).toEqual([{ path: 'event', body: { event: 'replied' } }]))
    // Said inside the panel, as the page behind it is hidden while it is open.
    await vi.waitFor(() =>
      expect(dialog.querySelector('[role="status"]')?.textContent).toContain(
        'Marked as replied. It now shows under Replied.',
      ),
    )
    expect(wrapper.text()).not.toContain('Marked as replied. It now shows under Replied.')
    // Focus goes back to the button that was pressed, not to the list (Robin, #411).
    expect(document.activeElement?.id.endsWith('-mark')).toBe(true)
  })

  it('sends a reply from hello@ and shows it on our side of the conversation', async () => {
    sending = 'live'
    await mount(`/admin/hello?message=${OTTER}`)
    await vi.waitFor(() =>
      expect(document.querySelector('[role="dialog"] textarea')).not.toBeNull(),
    )
    const dialog = document.querySelector('[role="dialog"]')!
    expect(dialog.textContent).toContain('Sent from hello@kinmeet')
    expect(dialog.textContent).not.toContain('test site')
    const box = dialog.querySelector('textarea')!
    // The box has a visible label.
    expect(dialog.querySelector(`label[for="${box.id}"]`)?.textContent).toContain('Your reply')
    box.value = 'Yes, there is one by the beach.'
    box.dispatchEvent(new Event('input'))
    await flushPromises()
    const send = Array.from(dialog.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Send reply',
    )!
    const thread = dialog.querySelector('ol')
    send.click()
    await vi.waitFor(() =>
      expect(posted).toEqual([
        { path: 'reply', body: { text: 'Yes, there is one by the beach.' } },
      ]),
    )
    await vi.waitFor(() =>
      expect(dialog.querySelector('.hello-bubble--ours')?.textContent).toContain(
        'Yes, there is one by the beach.',
      ),
    )
    // The conversation was refreshed in place, not cleared and drawn again (Robin, #411).
    expect(dialog.querySelector('ol')).toBe(thread)
    expect(dialog.querySelector('[role="status"]')?.textContent).toContain('Reply sent.')
    expect(dialog.textContent).toContain('You, ')
    expect(document.activeElement).toBe(dialog.querySelector('textarea'))
    // Marking by hand stays, for a reply sent another way.
    expect(dialog.textContent).toContain('I replied another way')
    await expectNoAxeViolations(dialog)
  })

  it('says a test site keeps the reply but sends nothing', async () => {
    sending = 'capture'
    await mount(`/admin/hello?message=${OTTER}`)
    await vi.waitFor(() =>
      expect(document.querySelector('[role="dialog"] textarea')).not.toBeNull(),
    )
    const dialog = document.querySelector('[role="dialog"]')!
    expect(dialog.textContent).toContain('This is a test site, so nothing is really emailed.')
    // The note is read out with the box, as part of its description.
    expect(describedBy(dialog.querySelector('textarea')!)).toContain(
      'This is a test site, so nothing is really emailed.',
    )
  })

  it('asks for some words before sending, and says when sending fails', async () => {
    sending = 'live'
    await mount(`/admin/hello?message=${OTTER}`)
    await vi.waitFor(() =>
      expect(document.querySelector('[role="dialog"] textarea')).not.toBeNull(),
    )
    const dialog = document.querySelector('[role="dialog"]')!
    const send = () =>
      Array.from(dialog.querySelectorAll('button'))
        .find((b) => b.textContent?.trim() === 'Send reply')!
        .click()
    send()
    await vi.waitFor(() => expect(dialog.textContent).toContain('Write your reply first.'))
    expect(posted).toEqual([])
    const box = dialog.querySelector('textarea')!
    expect(document.activeElement).toBe(box)
    // The box says it is wrong, and the error is read out with it.
    expect(box.getAttribute('aria-invalid')).toBe('true')
    expect(describedBy(box)).toContain('Write your reply first.')

    replyRefusal = 'send_failed'
    box.value = 'Hello.'
    box.dispatchEvent(new Event('input'))
    await flushPromises()
    // Typing clears the error.
    expect(box.getAttribute('aria-invalid')).not.toBe('true')
    expect(describedBy(box)).not.toContain('Write your reply first.')
    send()
    await vi.waitFor(() =>
      expect(dialog.querySelector('[role="alert"]')?.textContent).toContain(
        "The reply couldn't be sent. Nothing was saved.",
      ),
    )

    // An empty send after that shows only the new error, not the old one as well.
    box.value = ''
    box.dispatchEvent(new Event('input'))
    await flushPromises()
    send()
    await vi.waitFor(() => expect(dialog.textContent).toContain('Write your reply first.'))
    expect(dialog.querySelector('[role="alert"]')).toBeNull()
  })

  it('keeps an unsent reply for each message, so switching back finds it (D24)', async () => {
    sending = 'live'
    await mount(`/admin/hello?message=${OTTER}`)
    await vi.waitFor(() =>
      expect(document.querySelector('[role="dialog"] textarea')).not.toBeNull(),
    )
    const box = () => document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')!
    box().value = 'A made-up reply, half written.'
    box().dispatchEvent(new Event('input'))
    await flushPromises()
    await useRouter().push({ query: { message: HERON } })
    await vi.waitFor(() =>
      expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Sample Heron'),
    )
    await vi.waitFor(() => expect(box()).not.toBeNull())
    expect(box().value).toBe('')
    await useRouter().push({ query: { message: OTTER } })
    await vi.waitFor(() =>
      expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
        'sample.otter@example.org',
      ),
    )
    await vi.waitFor(() => expect(box()?.value).toBe('A made-up reply, half written.'))
  })

  it('asks before closing with an unsent reply, with keeping it focused (D24)', async () => {
    sending = 'live'
    await mount(`/admin/hello?message=${OTTER}`)
    await vi.waitFor(() =>
      expect(document.querySelector('[role="dialog"] textarea')).not.toBeNull(),
    )
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!
    const box = dialog.querySelector('textarea')!
    box.value = 'A made-up reply, half written.'
    box.dispatchEvent(new Event('input'))
    await flushPromises()
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await vi.waitFor(() => expect(dialog.textContent).toContain("Your reply hasn't been sent."))
    // Still open, and the safe choice has focus.
    expect(useRouter().currentRoute.value.query.message).toBe(OTTER)
    expect(document.activeElement?.textContent?.trim()).toBe('Keep writing')
    await expectNoAxeViolations(dialog)
    ;(document.activeElement as HTMLElement).click()
    await vi.waitFor(() => expect(document.activeElement?.tagName).toBe('TEXTAREA'))
    expect((document.activeElement as HTMLTextAreaElement).value).toBe(
      'A made-up reply, half written.',
    )
    // The close button asks too, and Close for now closes, keeping the draft for later.
    dialog.querySelector<HTMLElement>('[data-slot="close"]')!.click()
    await vi.waitFor(() => expect(dialog.textContent).toContain("Your reply hasn't been sent."))
    Array.from(dialog.querySelectorAll('button'))
      .find((b) => b.textContent?.trim() === 'Close for now')!
      .click()
    await vi.waitFor(() => expect(useRouter().currentRoute.value.query.message).toBeUndefined())
    expect(useState<Record<string, string>>('admin:hello-drafts').value[OTTER]).toBe(
      'A made-up reply, half written.',
    )
  })

  it('closes straight away when nothing is written', async () => {
    sending = 'live'
    await mount(`/admin/hello?message=${OTTER}`)
    await vi.waitFor(() =>
      expect(document.querySelector('[role="dialog"] textarea')).not.toBeNull(),
    )
    document
      .querySelector('[role="dialog"] textarea')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await vi.waitFor(() => expect(useRouter().currentRoute.value.query.message).toBeUndefined())
  })

  it('says how much room is left near the limit', async () => {
    sending = 'live'
    await mount(`/admin/hello?message=${OTTER}`)
    await vi.waitFor(() =>
      expect(document.querySelector('[role="dialog"] textarea')).not.toBeNull(),
    )
    const box = document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')!
    expect(box.maxLength).toBe(10_000)
    box.value = 'a'.repeat(9_500)
    box.dispatchEvent(new Event('input'))
    await flushPromises()
    expect(describedBy(box)).toContain('9,500 of 10,000 characters.')
  })

  it('offers no reply box where sending is not set up', async () => {
    await mount(`/admin/hello?message=${OTTER}`)
    await vi.waitFor(() =>
      expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Mark as replied'),
    )
    expect(document.querySelector('[role="dialog"] textarea')).toBeNull()
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain(
      "Sending from this page isn't set up yet.",
    )
  })

  it('shows every other answer, so nothing is missed before passing it on', async () => {
    answers = { ...answers, extra: 'A made-up extra answer.' }
    await mount(`/admin/hello?message=${OTTER}`)
    await vi.waitFor(() =>
      expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
        'A made-up extra answer.',
      ),
    )
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Other answers')
  })

  it('shows other answers in words: option labels, Other words, address lines, file names (D5)', async () => {
    answers = {
      ...answers,
      group: 'other',
      'group:other': 'Sample Group',
      where: { line1: '1 Sample Street', town: 'Sampletown', postcode: 'ZZ1 1ZZ' },
      photo: [
        { id: 'made-up-file-key-0001', name: 'sample-photo.jpg', size: 1024, type: 'image/jpeg' },
      ],
    }
    await mount(`/admin/hello?message=${OTTER}`)
    const panel = () => document.querySelector('[role="dialog"]')!
    await vi.waitFor(() => expect(panel().textContent).toContain('A made-up group question'))
    const rows = [...panel().querySelectorAll('.hello-conv__others dt')].map((dt) => ({
      label: dt.textContent!.trim(),
      text: dt.nextElementSibling!.textContent!.trim(),
    }))
    expect(rows).toEqual([
      { label: 'A made-up group question', text: 'Sample Group' },
      { label: 'A made-up address question', text: '1 Sample Street\nSampletown\nZZ1 1ZZ' },
      { label: 'A made-up file question', text: 'sample-photo.jpg' },
    ])
    const text = panel().textContent!
    // The file's stored reference, raw ids and JSON never show, nor the Other words on a row
    // of their own.
    expect(text).not.toContain('made-up-file-key-0001')
    expect(text).not.toContain('image/jpeg')
    expect(text).not.toMatch(/[{}"]/)
    expect(text).not.toContain('group:other')
    expect(rows.filter((row) => row.text === 'Sample Group')).toHaveLength(1)
  })

  it('asks for the passkey again when closing the form needs it', async () => {
    registerEndpoint(`/api/admin/f/${FORM}/status`, {
      method: 'POST',
      handler: defineEventHandler((event) => {
        setResponseStatus(event, 403)
        return { ok: false, error: 'step_up_required' }
      }),
    })
    const wrapper = await mount()
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Close the form for now')!
      .trigger('click')
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Close it')!
      .trigger('click')
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        "Closing or opening the form needs you to confirm it's you.",
      ),
    )
    expect(wrapper.find('a[href^="/api/auth/sign-in?confirm=1"]').exists()).toBe(true)
  })

  it('asks for the passkey again when deleting needs it', async () => {
    await mount(`/admin/hello?message=${OTTER}`)
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull())
    const buttons = () => Array.from(document.querySelectorAll('[role="dialog"] button'))
    await vi.waitFor(() =>
      expect(buttons().some((b) => b.textContent?.trim() === 'Delete now')).toBe(true),
    )
    ;(buttons().find((b) => b.textContent?.trim() === 'Delete now') as HTMLElement).click()
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain('Delete this message now, before its date?'),
    )
    ;(buttons().find((b) => b.textContent?.trim() === 'Delete it') as HTMLElement).click()
    await vi.waitFor(() =>
      expect(
        document.querySelector('[role="dialog"] a[href^="/api/auth/sign-in?confirm=1"]'),
      ).not.toBeNull(),
    )
    expect(posted.map((p) => p.path)).toEqual(['delete'])
  })

  it('offers to set up a form to someone who may, and says who to ask to anyone else', async () => {
    overview = null
    setup = FORM
    let wrapper = await mount()
    expect(wrapper.text()).toContain("There's no say hello form yet.")
    expect(wrapper.find(`a[href="/admin/forms/${FORM}"]`).text()).toBe('Set up the say hello form')
    wrapper.unmount()
    wrappers = []
    clearNuxtData('admin:hello')
    setup = null
    wrapper = await mount()
    expect(wrapper.text()).toContain('Ask the secretary to set one up.')
    expect(wrapper.findAll('a')).toHaveLength(0)
  })

  it('offers to sign in again when the sign-in has ended', async () => {
    refusal = { status: 401, error: 'signed_out' }
    const wrapper = await mount()
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Your sign-in has ended. Sign in again to carry on.'),
    )
    expect(
      wrapper
        .findAll('a')
        .find((a) => a.text() === 'Sign in again')
        ?.attributes('href'),
    ).toBe('/api/auth/sign-in?next=%2Fadmin%2Fhello')
  })

  it('says so when the person may not read messages, and keeps Try again', async () => {
    refusal = { status: 403, error: 'forbidden' }
    const wrapper = await mount()
    await vi.waitFor(() => expect(wrapper.text()).toContain("Your role can't do this."))
    expect(wrapper.findAll('button').some((b) => b.text() === 'Try again')).toBe(true)
  })
})

/** The text of everything an element's aria-describedby points to. */
function describedBy(element: Element) {
  return (element.getAttribute('aria-describedby') ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ')
}
