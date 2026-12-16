import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { clearNuxtData } from '#imports'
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

// The say hello page (the founder's choice of 16 December 2026): the tiles, the list and the
// conversation, against made-up routes. Made-up names and messages only.
const FORM = '00000000-0000-4000-8000-00000000b001'
const OTTER = '00000000-0000-4000-8000-00000000b101'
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
  answers = { call_name: 'Sample Otter', message: 'Is there a meet\nnear the coast?' }
  refusal = null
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
    const current = wrapper.findAll('nav a').find((a) => a.attributes('aria-current') === 'page')
    expect(current?.text()).toContain('Replied')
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
