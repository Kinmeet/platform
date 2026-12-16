import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { defineEventHandler, getQuery, readBody, setResponseStatus } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import axe from 'axe-core'
import Responses from '../../../app/pages/admin/forms/[id]/responses.vue'
import type { Definition } from '../../../shared/forms/engine'

// A form's responses (ADR-0011, #173), against mocked admin routes. Made-up data only.
const FORM_ID = '00000000-0000-4000-8000-00000000f0bb'
const RESPONSE_ID = '00000000-0000-4000-8000-0000000a0001'
const base = `/api/admin/f/${FORM_ID}`

const definition: Definition = {
  format: 1,
  pages: [
    {
      id: 'page-1',
      title: 'About you',
      items: [
        {
          kind: 'question',
          id: 'q-name',
          key: 'community_name',
          type: 'text.short',
          label: 'Community name',
          dataClass: 'personal',
        },
        {
          kind: 'question',
          id: 'q-adult',
          key: 'adult',
          type: 'choice.single',
          label: 'Are you 18 or over?',
          dataClass: 'internal',
          options: [
            { id: 'o-yes', label: 'Yes' },
            { id: 'o-no', label: 'No' },
          ],
        },
        {
          kind: 'question',
          id: 'q-why',
          key: 'why',
          type: 'text.long',
          label: 'Why would you like to help?',
          dataClass: 'personal',
        },
      ],
    },
  ],
  workflow: {
    stages: [
      { key: 'new', name: 'New', kind: 'open' },
      { key: 'approved', name: 'Accepted', kind: 'approved' },
      { key: 'declined', name: 'Not taken forward', kind: 'declined' },
    ],
    transitions: [
      {
        key: 'accept',
        from: 'new',
        to: 'approved',
        label: 'Accept',
        who: 'staff',
        needsReason: true,
      },
      {
        // A decision always needs a reason, even where the flag is off (Ezra, #182).
        key: 'decline',
        from: 'new',
        to: 'declined',
        label: 'Decline',
        who: 'staff',
        needsReason: false,
      },
    ],
  },
} as Definition

let stage: string
let purpose: string
let versionBase: string
let moves: { transition: string; from: string; to: string; reason?: string; at: number }[]
let answers: Record<string, string>
let address: string
let posts: { path: string; body: unknown }[]
let refusal: { status: number; error: string } | null
type Page = { ids: string[]; total: number; newer: number; next: string | null }
/** Pages of the list by cursor ('' for the newest), or null for one page holding RESPONSE_ID. */
let pages: Record<string, Page> | null
let cursors: string[]
let wrappers: { unmount: () => void }[] = []
/** A secretary may do everything here. */
const ALL = { move: true, decide: true, export: true, delete: true, handOver: true }
let can: typeof ALL

beforeEach(() => {
  stage = 'new'
  purpose = 'trustee_application'
  versionBase = 'outcome_told'
  moves = []
  answers = { 'q-name': 'Sample Group', 'q-adult': 'o-yes', 'q-why': 'A made-up reason.' }
  address = 'test.person@example.com'
  posts = []
  refusal = null
  pages = null
  cursors = []
  can = { ...ALL }
})
afterEach(() => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers = []
})

registerEndpoint(base, {
  method: 'GET',
  handler: defineEventHandler(() => ({
    ok: true,
    form: { id: FORM_ID, slug: 'sample-form', status: 'open', liveVersion: 1 },
    live: {
      id: 'version-1',
      state: 'live',
      number: 1,
      definition,
      settings: { purpose, readers: ['secretary'], audience: 'anyone' },
    },
    working: null,
  })),
})
registerEndpoint(`${base}/responses`, {
  method: 'GET',
  handler: defineEventHandler((event) => {
    const before = String(getQuery(event).before ?? '')
    cursors.push(before)
    const page = pages?.[before] ?? { ids: [RESPONSE_ID], total: 1, newer: 0, next: null }
    return {
      ok: true,
      responses: page.ids.map((id, n) => ({
        id,
        stage,
        receivedAt: 1_798_000_000 - n,
        locale: 'en-GB',
      })),
      total: page.total,
      newer: page.newer,
      next: page.next,
      can,
    }
  }),
})
registerEndpoint(`${base}/responses/${RESPONSE_ID}`, {
  method: 'GET',
  handler: defineEventHandler(() => ({
    ok: true,
    response: {
      id: RESPONSE_ID,
      stage,
      receivedAt: 1_798_000_000,
      versionId: 'version-1',
      locale: 'en-GB',
      address,
      answers,
      moves,
    },
    version: { number: 1, definition, retentionBase: versionBase },
  })),
})
for (const path of ['move', 'delete', 'safeguarding', 'event']) {
  registerEndpoint(`${base}/responses/${RESPONSE_ID}/${path}`, {
    method: 'POST',
    handler: defineEventHandler(async (event) => {
      const body = path === 'move' || path === 'event' ? await readBody(event) : undefined
      posts.push({ path, body })
      if (refusal) {
        setResponseStatus(event, refusal.status)
        return { ok: false, error: refusal.error }
      }
      if (path === 'move') {
        const move = body as { transition: string; reason?: string }
        stage = move.transition === 'accept' ? 'approved' : 'declined'
        moves = [
          ...moves,
          {
            transition: move.transition,
            from: 'new',
            to: stage,
            reason: move.reason,
            at: 1_798_100_000,
          },
        ]
      }
      if (path === 'event') {
        const name = (body as { event: string }).event
        moves = [...moves, { transition: `@${name}`, from: stage, to: stage, at: 1_798_200_000 }]
      }
      return { ok: true }
    }),
  })
}

type Wrapper = Awaited<ReturnType<typeof mountSuspended>>

async function mount() {
  const wrapper = await mountSuspended(Responses, {
    route: `/admin/forms/${FORM_ID}/responses`,
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  await flushPromises()
  await vi.waitFor(() => expect(wrapper.find('.forms-responses__list').exists()).toBe(true))
  return wrapper
}
const button = (wrapper: Wrapper, text: string) => {
  const found = wrapper
    .findAll('button')
    .find((b: { text: () => string }) => b.text() === text || b.text().startsWith(text))
  if (!found) throw new Error(`No button "${text}"`)
  return found
}
/** axe on the mounted screen; colour contrast needs real layout, so the e2e scan covers it. */
async function expectNoAxeViolations(element: Element) {
  const results = await axe.run(element, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    rules: { 'color-contrast': { enabled: false } },
  })
  expect(results.violations.map((v) => ({ rule: v.id, targets: v.nodes.length }))).toEqual([])
}
async function openFirst(wrapper: Wrapper) {
  await wrapper.find('.forms-responses__list button').trigger('click')
  await vi.waitFor(() => expect(wrapper.find('.forms-responses__detail').exists()).toBe(true))
}

describe('a form’s responses for a reader with fewer permissions (#254)', () => {
  it('offers the chair nothing but reading and passing on', async () => {
    can = { move: false, decide: false, export: false, delete: false, handOver: true }
    const wrapper = await mount()
    await openFirst(wrapper)
    const labels = wrapper.findAll('button').map((b) => b.text())
    for (const hidden of ['Accept', 'Decline', 'Delete now', 'Export to a spreadsheet'])
      expect(labels, hidden).not.toContain(hidden)
    expect(labels).toContain('Pass to safeguarding')
    expect(wrapper.find('textarea').exists()).toBe(false)
    await expectNoAxeViolations(wrapper.element)
  })

  it('offers someone who only decides the decisions, and not the event or delete', async () => {
    can = { move: false, decide: true, export: false, delete: false, handOver: false }
    stage = 'new'
    const wrapper = await mount()
    await openFirst(wrapper)
    const labels = wrapper.findAll('button').map((b) => b.text())
    expect(labels).toContain('Accept')
    expect(labels).toContain('Decline')
    expect(labels).not.toContain('Delete now')
    expect(labels).not.toContain('Pass to safeguarding')
    expect(wrapper.text()).not.toContain('Other actions')
  })
})

describe('a form’s responses', () => {
  it('lists responses with their stage', async () => {
    const wrapper = await mount()
    const item = wrapper.find('.forms-responses__list li')
    expect(item.text()).toContain('Answer 1')
    expect(item.text()).toContain('New')
  })

  it('leads back to the area its purpose belongs to (#321)', async () => {
    let wrapper = await mount()
    let back = wrapper.findAll('a').find((a) => a.text() === 'Back to applications')
    expect(back?.attributes('href')).toBe('/admin/applications')
    wrapper.unmount()
    purpose = 'say_hello'
    wrapper = await mount()
    back = wrapper.findAll('a').find((a) => a.text() === 'Back to say hello messages')
    expect(back?.attributes('href')).toBe('/admin/hello')
  })

  it('reads a response back against its version', async () => {
    const wrapper = await mount()
    await openFirst(wrapper)
    const answers = wrapper.find('.forms-responses__answers').text()
    expect(answers).toContain('Community name')
    expect(answers).toContain('Sample Group')
    expect(answers).toContain('Are you 18 or over?')
    expect(answers).toContain('Yes')
    expect(wrapper.find('.forms-responses__detail').text()).toContain('test.person@example.com')
    expect(document.activeElement?.id).toBe('response-heading')
  })

  it('asks for a reason before a decision', async () => {
    const wrapper = await mount()
    await openFirst(wrapper)
    await button(wrapper, 'Accept').trigger('click')
    await flushPromises()
    expect(posts).toHaveLength(0)
    expect(wrapper.text()).toContain('Write a reason for the record first.')

    await wrapper.find('textarea').setValue('Made-up reason')
    await button(wrapper, 'Accept').trigger('click')
    await vi.waitFor(() => expect(wrapper.text()).toContain('Moved to Accepted.'))
    expect(posts).toEqual([
      { path: 'move', body: { transition: 'accept', reason: 'Made-up reason' } },
    ])
    expect(wrapper.find('.forms-responses__detail').text()).toContain('Reason: Made-up reason')
  })

  it('asks for the passkey again before deleting', async () => {
    refusal = { status: 403, error: 'step_up_required' }
    const wrapper = await mount()
    await openFirst(wrapper)
    await button(wrapper, 'Delete now').trigger('click')
    expect(posts).toHaveLength(0)
    await button(wrapper, 'Yes, delete them').trigger('click')
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain("Deleting needs you to confirm it's you."),
    )
    // The re-check opens on this page (#377), so the open response stays where it was.
    expect(wrapper.find('a[href^="/api/auth/sign-in?confirm=1"]').exists()).toBe(false)
    expect(wrapper.findAll('button').some((b) => b.text() === "Confirm it's you")).toBe(true)
  })

  it('passes free text to safeguarding after a check', async () => {
    const wrapper = await mount()
    await openFirst(wrapper)
    await button(wrapper, 'Pass to safeguarding').trigger('click')
    expect(wrapper.text()).toContain("It can't be undone.")
    await button(wrapper, 'Yes, pass it on').trigger('click')
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Passed to the safeguarding lead and deleted here.'),
    )
    expect(posts.map((p) => p.path)).toEqual(['safeguarding'])
    expect(wrapper.find('.forms-responses__detail').exists()).toBe(false)
  })

  it('asks for a reason before any decision, even where the step does not say so', async () => {
    const wrapper = await mount()
    await openFirst(wrapper)
    await button(wrapper, 'Decline').trigger('click')
    await flushPromises()
    expect(posts).toHaveLength(0)
    expect(wrapper.text()).toContain('Write a reason for the record first.')
    expect(document.activeElement?.tagName).toBe('TEXTAREA')
  })

  it('shows hidden characters in answers and the address rather than hiding them', async () => {
    answers = { ...answers, 'q-why': 'A made-up\u202Ereason' }
    address = 'test.person\u200B@example.com'
    const wrapper = await mount()
    await openFirst(wrapper)
    const detail = wrapper.find('.forms-responses__detail').text()
    expect(detail).toContain('A made-up[U+202E]reason')
    expect(detail).toContain('test.person[U+200B]@example.com')
    expect(detail).not.toContain('\u202E')
  })

  it('records the outcome being told only once a decision is made, and only once', async () => {
    const wrapper = await mount()
    await openFirst(wrapper)
    expect(wrapper.text()).not.toContain('Mark the outcome told')
    await wrapper.find('textarea').setValue('Made-up reason')
    await button(wrapper, 'Accept').trigger('click')
    await vi.waitFor(() => expect(wrapper.text()).toContain('Mark the outcome told'))
    await button(wrapper, 'Mark the outcome told').trigger('click')
    await vi.waitFor(() => expect(wrapper.text()).toContain('Recorded that the outcome was told.'))
    expect(posts.at(-1)).toEqual({ path: 'event', body: { event: 'outcome_told' } })
    expect(wrapper.text()).not.toContain('Mark the outcome told')
    expect(wrapper.find('.forms-responses__detail').text()).toContain('the outcome was told.')
  })

  it('records a reply for a purpose kept from the last reply', async () => {
    // The response's own version counts from the last reply, though the form's purpose now
    // counts from the outcome: the server checks the response's version (Ezra, #182).
    versionBase = 'replied'
    const wrapper = await mount()
    await openFirst(wrapper)
    await button(wrapper, 'Mark a reply sent').trigger('click')
    await vi.waitFor(() => expect(wrapper.text()).toContain('Reply recorded.'))
    expect(posts).toEqual([{ path: 'event', body: { event: 'replied' } }])
    // Each reply starts the time again, so the button stays.
    expect(button(wrapper, 'Mark a reply sent').exists()).toBe(true)
  })

  it('offers the event of the response’s own version after the form’s purpose changes', async () => {
    // The form now counts from the last reply, but this response was given on a version that
    // counts from the outcome being told, which is what the server records against.
    purpose = 'say_hello'
    const wrapper = await mount()
    await openFirst(wrapper)
    expect(wrapper.text()).not.toContain('Mark a reply sent')
    await wrapper.find('textarea').setValue('Made-up reason')
    await button(wrapper, 'Accept').trigger('click')
    await vi.waitFor(() => expect(wrapper.text()).toContain('Mark the outcome told'))
    expect(wrapper.text()).not.toContain('Mark a reply sent')
  })

  it('moves focus into a check and back out when it is cancelled', async () => {
    const wrapper = await mount()
    await openFirst(wrapper)
    await button(wrapper, 'Delete now').trigger('click')
    await flushPromises()
    // The warning takes focus first, so it is read before the button that acts on it. The
    // element itself is checked, because the page's body holds the same text (Kit, #182).
    const warning = wrapper.findAll('p').find((p) => p.text().endsWith("It can't be undone."))
    expect(document.activeElement).not.toBe(document.body)
    expect(document.activeElement).toBe(warning?.element)
    await button(wrapper, 'Cancel').trigger('click')
    await flushPromises()
    expect(document.activeElement).not.toBe(document.body)
    expect(document.activeElement).toBe(button(wrapper, 'Delete now').element)
    await expectNoAxeViolations(wrapper.element)
  })
})

describe('pages of a long list (#226)', () => {
  const other = (n: number) => `00000000-0000-4000-8000-0000000b${String(n).padStart(4, '0')}`

  it('pages older and newer, numbering answers from the newest and moving focus to the list', async () => {
    pages = {
      '': { ids: [other(1), other(2)], total: 3, newer: 0, next: 'cursor-1' },
      'cursor-1': { ids: [RESPONSE_ID], total: 3, newer: 2, next: null },
    }
    const wrapper = await mount()
    const numbers = () => wrapper.findAll('.forms-responses__list li').map((li) => li.text())
    expect(numbers()[0]).toContain('Answer 3')
    expect(numbers()[1]).toContain('Answer 2')
    expect(wrapper.text()).toContain('Showing 2 of 3 answers.')
    expect(() => button(wrapper, 'Newer answers')).toThrow()

    await button(wrapper, 'Older answers').trigger('click')
    await vi.waitFor(() => expect(numbers()).toHaveLength(1))
    expect(cursors.at(-1)).toBe('cursor-1')
    expect(numbers()[0]).toContain('Answer 1')
    expect(document.activeElement?.id).toBe('responses-list')
    expect(() => button(wrapper, 'Older answers')).toThrow()

    await button(wrapper, 'Newer answers').trigger('click')
    await vi.waitFor(() => expect(numbers()).toHaveLength(2))
    expect(cursors.at(-1)).toBe('')
    expect(numbers()[0]).toContain('Answer 3')
    expect(document.activeElement?.id).toBe('responses-list')
  })

  it('steps back a page when the last answer on a later page goes, rather than saying there are none (Robin)', async () => {
    pages = {
      '': { ids: [other(1)], total: 2, newer: 0, next: 'cursor-1' },
      'cursor-1': { ids: [RESPONSE_ID], total: 2, newer: 1, next: null },
    }
    const wrapper = await mount()
    await button(wrapper, 'Older answers').trigger('click')
    await vi.waitFor(() =>
      expect(wrapper.find('.forms-responses__list li').text()).toContain('Answer 1'),
    )
    await openFirst(wrapper)
    // Once deleted, the later page is empty and the newest page holds the one answer left.
    pages = {
      '': { ids: [other(1)], total: 1, newer: 0, next: null },
      'cursor-1': { ids: [], total: 1, newer: 1, next: null },
    }
    await button(wrapper, 'Delete now').trigger('click')
    await button(wrapper, 'Yes, delete them').trigger('click')
    await vi.waitFor(() => expect(cursors.at(-1)).toBe(''))
    await vi.waitFor(() => expect(wrapper.findAll('.forms-responses__list li')).toHaveLength(1))
    expect(wrapper.text()).not.toContain('No answers have been received yet.')
  })
})
