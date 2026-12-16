import { DOMWrapper, flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { defineEventHandler, getQuery, readBody, setResponseStatus } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import axe from 'axe-core'
import Responses from '../../../app/pages/admin/forms/[id]/responses.vue'
import FormsResponsesBoard from '../../../app/components/forms/FormsResponsesBoard.vue'
import type { Definition } from '../../../shared/forms/engine'

// A form's responses (ADR-0011, #173; table, board and slide-over reader #387), against mocked
// admin routes. Made-up data only. The reader is a slide-over, drawn at the end of the document's
// body, so it is looked for there.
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
      { key: 'new', name: 'New', kind: 'pending' },
      { key: 'checking', name: 'Checking', kind: 'in_review' },
      { key: 'approved', name: 'Accepted', kind: 'approved' },
      { key: 'declined', name: 'Not taken forward', kind: 'declined' },
    ],
    transitions: [
      { key: 'check', from: 'new', to: 'checking', label: 'Start checking', who: 'staff' },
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
let posts: { path: string; id: string; body: unknown }[]
let refusal: { status: number; error: string } | null
type Page = { ids: string[]; total: number; newer: number; next: string | null }
/** Pages of the list by cursor ('' for the newest), or null for one page holding RESPONSE_ID. */
let pages: Record<string, Page> | null
let cursors: string[]
let stageAsked: (string | null)[]
/** The version the listed responses were sent on; the live one is version-1. */
let listVersion: string
/** Stages of particular responses in the list, where they differ from `stage`. */
let rowStages: Record<string, string>
/** While set, reading a response waits for it, as a slow network would. */
let gate: Promise<void> | null
let wrappers: { unmount: () => void }[] = []
/** A secretary may do everything here. */
const ALL = { move: true, decide: true, export: true, delete: true, handOver: true }
let can: typeof ALL
const other = (n: number) => `00000000-0000-4000-8000-0000000b${String(n).padStart(4, '0')}`
const TARGETS: Record<string, string> = {
  check: 'checking',
  accept: 'approved',
  decline: 'declined',
}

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
  stageAsked = []
  listVersion = 'version-1'
  gate = null
  rowStages = {}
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
      definition: { ...definition, presentation: { title: 'Sample trustee form' } },
      settings: { purpose, readers: ['secretary'], audience: 'anyone' },
    },
    working: null,
  })),
})
registerEndpoint(`${base}/responses`, {
  method: 'GET',
  handler: defineEventHandler((event) => {
    const query = getQuery(event)
    const before = String(query.before ?? '')
    const asked = typeof query.stage === 'string' ? query.stage : null
    cursors.push(before)
    stageAsked.push(asked)
    const page = pages?.[before] ?? { ids: [RESPONSE_ID], total: 1, newer: 0, next: null }
    const shown = asked && asked !== stage ? [] : page.ids
    return {
      ok: true,
      responses: shown.map((id, n) => ({
        id,
        stage: rowStages[id] ?? stage,
        receivedAt: 1_798_000_000 - n,
        versionId: listVersion,
        locale: 'en-GB',
        number: page.total - page.newer - n,
        deleteAfter: 1_830_000_000,
      })),
      total: asked ? shown.length : page.total,
      newer: page.newer,
      stages: { [stage]: page.total },
      next: page.next,
      can,
    }
  }),
})
for (const id of [RESPONSE_ID, other(1), other(2)]) {
  registerEndpoint(`${base}/responses/${id}`, {
    method: 'GET',
    handler: defineEventHandler(async () => ({
      ...(gate ? await gate.then(() => ({})) : {}),
      ok: true,
      response: {
        id,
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
    registerEndpoint(`${base}/responses/${id}/${path}`, {
      method: 'POST',
      handler: defineEventHandler(async (event) => {
        const body = path === 'move' || path === 'event' ? await readBody(event) : undefined
        posts.push({ path, id, body })
        if (refusal) {
          setResponseStatus(event, refusal.status)
          return { ok: false, error: refusal.error }
        }
        if (path === 'move') {
          const move = body as { transition: string; reason?: string }
          const from = stage
          stage = TARGETS[move.transition] ?? stage
          moves = [
            ...moves,
            {
              transition: move.transition,
              from,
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
}

type Wrapper = Awaited<ReturnType<typeof mountSuspended>>
/** The whole document, slide-over included. */
const page = () => new DOMWrapper(document.body)

async function mount(query = '') {
  const wrapper = await mountSuspended(Responses, {
    route: `/admin/forms/${FORM_ID}/responses${query}`,
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  await flushPromises()
  await vi.waitFor(() =>
    expect(
      wrapper.find('.forms-responses__table').exists() || wrapper.find('.forms-board').exists(),
    ).toBe(true),
  )
  return wrapper
}
const button = (text: string) => {
  const all = page().findAll('button')
  const found = all.find((b) => b.text() === text) ?? all.find((b) => b.text().startsWith(text))
  if (!found) throw new Error(`No button "${text}"`)
  return found
}
const reader = () => page().find('.forms-responses__detail')
/** While the reader is open, the rest of the page is hidden from assistive technology, as a
 * modal dialog should be, so the dialog is what is checked. */
const dialog = () => page().find('[role="dialog"]').element
const rows = (wrapper: Wrapper) =>
  wrapper.findAll('.forms-responses__table tbody tr').map((tr: DOMWrapper<Element>) =>
    tr
      .findAll('th, td')
      .map((cell: DOMWrapper<Element>) => cell.text())
      .join(' | '),
  )
/** axe on the mounted screen; colour contrast needs real layout, so the e2e scan covers it. */
async function expectNoAxeViolations(element: Element) {
  const results = await axe.run(element, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    rules: { 'color-contrast': { enabled: false } },
  })
  expect(results.violations.map((v) => ({ rule: v.id, targets: v.nodes.length }))).toEqual([])
}
async function openFirst(wrapper: Wrapper) {
  await wrapper.find('.forms-responses__read button').trigger('click')
  await vi.waitFor(() => expect(reader().exists()).toBe(true))
  await flushPromises()
}
/** Picks a move that asks for a reason, then confirms it with the reason given. */
async function decide(label: string, reason: string) {
  await button(label).trigger('click')
  await flushPromises()
  await page().find('textarea').setValue(reason)
  await button(`${label} with this reason`).trigger('click')
}

describe('a form’s responses for a reader with fewer permissions (#254)', () => {
  it('offers the chair nothing but reading and passing on', async () => {
    can = { move: false, decide: false, export: false, delete: false, handOver: true }
    const wrapper = await mount()
    await openFirst(wrapper)
    const labels = page()
      .findAll('button')
      .map((b) => b.text())
    for (const hidden of ['Accept', 'Decline', 'Start checking', 'Delete now'])
      expect(labels, hidden).not.toContain(hidden)
    expect(labels).not.toContain('Export to a spreadsheet')
    expect(labels).toContain('Pass to safeguarding')
    expect(page().find('textarea').exists()).toBe(false)
    await expectNoAxeViolations(dialog())
  })

  it('offers someone who only decides the decisions, and not other moves, the event or delete', async () => {
    can = { move: false, decide: true, export: false, delete: false, handOver: false }
    const wrapper = await mount()
    await openFirst(wrapper)
    const labels = page()
      .findAll('button')
      .map((b) => b.text())
    expect(labels).toContain('Accept')
    expect(labels).toContain('Decline')
    expect(labels).not.toContain('Start checking')
    expect(labels).not.toContain('Delete now')
    expect(labels).not.toContain('Pass to safeguarding')
    expect(reader().text()).not.toContain('Other actions')
  })
})

describe('a form’s responses', () => {
  it('heads the page with the form’s name and lists responses with their stage and date', async () => {
    const wrapper = await mount()
    expect(wrapper.find('h1').text()).toBe('Sample trustee form')
    expect(wrapper.text()).toContain('/f/sample-form')
    const [row] = rows(wrapper)
    expect(row).toMatch(/^1\b/)
    expect(row).toContain('New')
    expect(row).toContain('28 December 2027')
    await expectNoAxeViolations(wrapper.element)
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

  it('filters the table by a stage tile, and shows every stage again', async () => {
    const wrapper = await mount()
    const tile = wrapper.findAll('.forms-tile').find((b) => b.text().includes('Checking'))!
    expect(tile.attributes('aria-pressed')).toBe('false')
    await tile.trigger('click')
    await vi.waitFor(() => expect(stageAsked.at(-1)).toBe('checking'))
    await vi.waitFor(() => expect(rows(wrapper)).toHaveLength(0))
    expect(wrapper.text()).toContain('No responses are at this stage.')
    expect(wrapper.find('table').exists()).toBe(false)
    expect(
      wrapper
        .findAll('.forms-tile')
        .find((b) => b.text().includes('Checking'))!
        .attributes('aria-pressed'),
    ).toBe('true')
    await button('Show every stage').trigger('click')
    await vi.waitFor(() => expect(stageAsked.at(-1)).toBe(null))
    await vi.waitFor(() => expect(rows(wrapper)).toHaveLength(1))
  })

  it('reads a response back against its version, in a slide-over', async () => {
    const wrapper = await mount()
    await openFirst(wrapper)
    const answers = page().find('.forms-responses__answers + .forms-responses__page').text()
    expect(answers).toContain('Community name')
    expect(answers).toContain('Sample Group')
    expect(answers).toContain('Are you 18 or over?')
    expect(answers).toContain('Yes')
    expect(reader().text()).toContain('test.person@example.com')
    expect(page().find('[role="dialog"]').text()).toContain('Response 1')
    expect(document.activeElement?.id).toBe('response-heading')
    await expectNoAxeViolations(dialog())
  })

  it('makes a move that needs no reason at once', async () => {
    const wrapper = await mount()
    await openFirst(wrapper)
    await button('Start checking').trigger('click')
    await vi.waitFor(() => expect(page().text()).toContain('Moved to Checking.'))
    // The button pressed is drawn again, so focus goes to the response's heading (Robin, #403).
    expect(document.activeElement?.id).toBe('response-heading')
    expect(posts).toEqual([{ path: 'move', id: RESPONSE_ID, body: { transition: 'check' } }])
  })

  it('asks for a reason before a decision', async () => {
    const wrapper = await mount()
    await openFirst(wrapper)
    expect(page().find('textarea').exists()).toBe(false)
    await button('Accept').trigger('click')
    await flushPromises()
    expect(posts).toHaveLength(0)
    expect(document.activeElement?.tagName).toBe('TEXTAREA')
    await button('Accept with this reason').trigger('click')
    await flushPromises()
    expect(posts).toHaveLength(0)
    expect(page().text()).toContain('Write a reason for the record first.')

    await page().find('textarea').setValue('Made-up reason')
    await button('Accept with this reason').trigger('click')
    await vi.waitFor(() => expect(page().text()).toContain('Moved to Accepted.'))
    expect(posts).toEqual([
      { path: 'move', id: RESPONSE_ID, body: { transition: 'accept', reason: 'Made-up reason' } },
    ])
    expect(reader().text()).toContain('Reason: Made-up reason')
  })

  it('puts focus back on the move when a reason is cancelled', async () => {
    const wrapper = await mount()
    await openFirst(wrapper)
    await button('Decline').trigger('click')
    await flushPromises()
    await button('Cancel').trigger('click')
    await flushPromises()
    expect(page().find('textarea').exists()).toBe(false)
    expect(document.activeElement).toBe(button('Decline').element)
  })

  it('asks for the passkey again before deleting', async () => {
    refusal = { status: 403, error: 'step_up_required' }
    const wrapper = await mount()
    await openFirst(wrapper)
    await button('Delete now').trigger('click')
    expect(posts).toHaveLength(0)
    await button('Yes, delete them').trigger('click')
    await vi.waitFor(() =>
      expect(page().text()).toContain("Deleting needs you to confirm it's you."),
    )
    // The re-check opens on this page (#377), so the open response stays where it was.
    expect(page().find('a[href^="/api/auth/sign-in?confirm=1"]').exists()).toBe(false)
    expect(
      page()
        .findAll('button')
        .some((b) => b.text() === "Confirm it's you"),
    ).toBe(true)
  })

  it('passes free text to safeguarding after a check, and closes the reader', async () => {
    const wrapper = await mount()
    await openFirst(wrapper)
    await button('Pass to safeguarding').trigger('click')
    expect(reader().text()).toContain("It can't be undone.")
    await button('Yes, pass it on').trigger('click')
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Passed to the safeguarding lead and deleted here.'),
    )
    expect(posts.map((p) => p.path)).toEqual(['safeguarding'])
    await vi.waitFor(() => expect(reader().exists()).toBe(false))
  })

  it('asks for a reason before any decision, even where the step does not say so', async () => {
    const wrapper = await mount()
    await openFirst(wrapper)
    await button('Decline').trigger('click')
    await flushPromises()
    expect(posts).toHaveLength(0)
    expect(document.activeElement?.tagName).toBe('TEXTAREA')
    await button('Decline with this reason').trigger('click')
    await flushPromises()
    expect(posts).toHaveLength(0)
    expect(page().text()).toContain('Write a reason for the record first.')
  })

  it('shows hidden characters in answers and the address rather than hiding them', async () => {
    answers = { ...answers, 'q-why': 'A made-up‮reason' }
    address = 'test.person​@example.com'
    const wrapper = await mount()
    await openFirst(wrapper)
    const detail = reader().text()
    expect(detail).toContain('A made-up[U+202E]reason')
    expect(detail).toContain('test.person[U+200B]@example.com')
    expect(detail).not.toContain('‮')
  })

  it('records the outcome being told only once a decision is made, and only once', async () => {
    const wrapper = await mount()
    await openFirst(wrapper)
    expect(page().text()).not.toContain('Mark the outcome told')
    await decide('Accept', 'Made-up reason')
    await vi.waitFor(() => expect(page().text()).toContain('Mark the outcome told'))
    await button('Mark the outcome told').trigger('click')
    await vi.waitFor(() => expect(page().text()).toContain('Recorded that the outcome was told.'))
    expect(posts.at(-1)).toEqual({
      path: 'event',
      id: RESPONSE_ID,
      body: { event: 'outcome_told' },
    })
    expect(page().text()).not.toContain('Mark the outcome told')
    expect(reader().text()).toContain('the outcome was told.')
  })

  it('records a reply for a purpose kept from the last reply', async () => {
    // The response's own version counts from the last reply, though the form's purpose now
    // counts from the outcome: the server checks the response's version (Ezra, #182).
    versionBase = 'replied'
    const wrapper = await mount()
    await openFirst(wrapper)
    await button('Mark a reply sent').trigger('click')
    await vi.waitFor(() => expect(page().text()).toContain('Reply recorded.'))
    expect(posts).toEqual([{ path: 'event', id: RESPONSE_ID, body: { event: 'replied' } }])
    // Each reply starts the time again, so the button stays.
    expect(button('Mark a reply sent').exists()).toBe(true)
  })

  it('offers the event of the response’s own version after the form’s purpose changes', async () => {
    // The form now counts from the last reply, but this response was given on a version that
    // counts from the outcome being told, which is what the server records against.
    purpose = 'say_hello'
    const wrapper = await mount()
    await openFirst(wrapper)
    expect(page().text()).not.toContain('Mark a reply sent')
    await decide('Accept', 'Made-up reason')
    await vi.waitFor(() => expect(page().text()).toContain('Mark the outcome told'))
    expect(page().text()).not.toContain('Mark a reply sent')
  })

  it('moves focus into a check and back out when it is cancelled', async () => {
    const wrapper = await mount()
    await openFirst(wrapper)
    await button('Delete now').trigger('click')
    await flushPromises()
    // The warning takes focus first, so it is read before the button that acts on it. The
    // element itself is checked, because the page's body holds the same text (Kit, #182).
    const warning = page()
      .findAll('p')
      .find((p) => p.text().startsWith('This deletes the answers now'))
    expect(document.activeElement).not.toBe(document.body)
    expect(document.activeElement).toBe(warning?.element)
    await button('Cancel').trigger('click')
    await flushPromises()
    expect(document.activeElement).not.toBe(document.body)
    expect(document.activeElement).toBe(button('Delete now').element)
    await expectNoAxeViolations(dialog())
  })

  it('reads a response again after a move takes it out of the stage the table shows (Theo, #403)', async () => {
    const wrapper = await mount('?stage=new')
    await openFirst(wrapper)
    await button('Start checking').trigger('click')
    await vi.waitFor(() => expect(page().text()).toContain('Moved to Checking.'))
    await vi.waitFor(() => expect(rows(wrapper)).toHaveLength(0))
    expect(page().find('[role="dialog"] .forms-stage').text()).toBe('Checking')
    // Its old stage's moves are gone: from Checking this made-up form has none.
    expect(
      page()
        .findAll('button')
        .map((b) => b.text()),
    ).not.toContain('Start checking')
    expect(page().text()).not.toContain('0 of')
  })

  it('gives a stage the newest version no longer has a tile of its own (Theo, #403)', async () => {
    stage = 'old_stage'
    const wrapper = await mount()
    expect(wrapper.findAll('.forms-tile').map((t) => t.text())).toEqual(
      expect.arrayContaining([expect.stringContaining('From an earlier version of the form')]),
    )
    wrapper.unmount()
    const board = await mount('?view=board')
    expect(board.find('.forms-board__column[data-stage="old_stage"]').text()).toContain(
      'Response 1',
    )
  })

  it('puts focus back on the response’s Read button when the reader closes (Robin, #403)', async () => {
    const wrapper = await mount()
    await openFirst(wrapper)
    await page().find('[role="dialog"] [data-slot="close"]').trigger('click')
    await vi.waitFor(() => expect(reader().exists()).toBe(false))
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(wrapper.find('.forms-responses__read button').element),
    )
  })

  it('says how many responses a stage tile shows, for screen readers (Robin, #403)', async () => {
    const wrapper = await mount()
    const status = () => wrapper.find('p.sr-only[role="status"]').text()
    expect(status()).toBe('Responses at every stage: 1.')
    await wrapper
      .findAll('.forms-tile')
      .find((b) => b.text().includes('New'))!
      .trigger('click')
    await vi.waitFor(() => expect(status()).toBe('Responses at New: 1.'))
    // A move doesn't say it again.
    await openFirst(wrapper)
    await button('Start checking').trigger('click')
    await vi.waitFor(() => expect(posts).toHaveLength(1))
    await flushPromises()
    expect(status()).toBe('Responses at New: 1.')
  })

  it('copies a link to the response, since its number can change (Ezra, #403)', async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    try {
      const wrapper = await mount()
      await openFirst(wrapper)
      await button('Copy link to this response').trigger('click')
      await vi.waitFor(() =>
        expect(page().find('[role="dialog"]').text()).toContain('Link copied.'),
      )
      expect(writeText).toHaveBeenCalledWith(
        `${window.location.origin}/admin/forms/${FORM_ID}/responses?response=${RESPONSE_ID}`,
      )
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('opens the response the review queue links to', async () => {
    await mount(`?response=${RESPONSE_ID}`)
    await vi.waitFor(() => expect(reader().exists()).toBe(true))
  })
})

describe('the board (#387)', () => {
  it('shows a column per stage with the responses as cards', async () => {
    const wrapper = await mount('?view=board')
    const columns = wrapper.findAll('.forms-board__column')
    expect(columns.map((c) => c.find('h2 span').text())).toEqual([
      'New',
      'Checking',
      'Accepted',
      'Not taken forward',
    ])
    expect(columns[0]!.find('.forms-board__card').text()).toContain('Response 1')
    expect(columns[1]!.text()).toContain('None at this stage.')
    // The tiles would only repeat the columns' counts.
    expect(wrapper.find('.forms-tile').exists()).toBe(false)
    await expectNoAxeViolations(wrapper.element)
  })

  it('opens a card in the same reader', async () => {
    const wrapper = await mount('?view=board')
    await wrapper.find('.forms-board__card').trigger('click')
    await vi.waitFor(() => expect(reader().exists()).toBe(true))
  })

  it('makes a move at once when a card is dropped on a stage that needs no reason', async () => {
    const wrapper = await mount('?view=board')
    wrapper.findComponent(FormsResponsesBoard).vm.$emit('drop', RESPONSE_ID, 'checking')
    await vi.waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual({ path: 'move', id: RESPONSE_ID, body: { transition: 'check' } })
    expect(reader().exists()).toBe(false)
  })

  it('opens the reader asking for a reason when a card is dropped on a decision', async () => {
    const wrapper = await mount('?view=board')
    wrapper.findComponent(FormsResponsesBoard).vm.$emit('drop', RESPONSE_ID, 'declined')
    await vi.waitFor(() => expect(page().find('textarea').exists()).toBe(true))
    await flushPromises()
    expect(posts).toHaveLength(0)
    expect(document.activeElement?.tagName).toBe('TEXTAREA')
    await page().find('textarea').setValue('Made-up reason')
    await button('Decline with this reason').trigger('click')
    await vi.waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]!.body).toEqual({ transition: 'decline', reason: 'Made-up reason' })
  })

  it('opens a response sent on an older version before moving it (Theo, #403)', async () => {
    listVersion = 'version-0'
    const wrapper = await mount('?view=board')
    wrapper.findComponent(FormsResponsesBoard).vm.$emit('drop', RESPONSE_ID, 'checking')
    await vi.waitFor(() => expect(posts).toHaveLength(1))
    expect(reader().exists()).toBe(true)
    expect(posts[0]).toEqual({ path: 'move', id: RESPONSE_ID, body: { transition: 'check' } })
  })

  it('marks no card as a toggle button or with an English drag description (Robin, #403)', async () => {
    const wrapper = await mount('?view=board')
    const card = wrapper.find('.forms-board__card')
    expect(card.attributes('aria-pressed')).toBeUndefined()
    expect(card.attributes('aria-roledescription')).toBeUndefined()
  })

  it('steps through responses in the order they came in, not column by column (Theo, #403)', async () => {
    pages = { '': { ids: [other(1), other(2), RESPONSE_ID], total: 3, newer: 0, next: null } }
    rowStages = { [other(1)]: 'checking' }
    const wrapper = await mount('?view=board')
    const columns = wrapper.findAll('.forms-board__column')
    expect(
      columns[0]!.findAll('.forms-board__card').map((c) => c.attributes('data-response')),
    ).toEqual([other(2), RESPONSE_ID])
    expect(columns[1]!.find('.forms-board__card').attributes('data-response')).toBe(other(1))

    await wrapper.find(`[data-response="${other(2)}"]`).trigger('click')
    await vi.waitFor(() => expect(reader().text()).toContain('2 of 3 shown'))
    await button('Newer').trigger('click')
    await vi.waitFor(() => expect(reader().text()).toContain('1 of 3 shown'))
    expect(page().find('[role="dialog"]').text()).toContain('Response 3')
  })

  it('offers only the stages the reader may move to', async () => {
    can = { move: true, decide: false, export: false, delete: false, handOver: false }
    const wrapper = await mount('?view=board')
    const targets = wrapper.findComponent(FormsResponsesBoard).props('targets') as (
      from: string,
    ) => string[]
    expect(targets('new')).toEqual(['checking'])
  })
})

describe('pages of a long list (#226)', () => {
  it('pages older and newer, numbering responses from the oldest and moving focus to the list', async () => {
    pages = {
      '': { ids: [other(1), other(2)], total: 3, newer: 0, next: 'cursor-1' },
      'cursor-1': { ids: [RESPONSE_ID], total: 3, newer: 2, next: null },
    }
    const wrapper = await mount()
    expect(rows(wrapper)[0]).toMatch(/^3\b/)
    expect(rows(wrapper)[1]).toMatch(/^2\b/)
    expect(wrapper.text()).toContain('Showing 2 of 3 answers.')
    expect(() => button('Newer answers')).toThrow()

    await button('Older answers').trigger('click')
    await vi.waitFor(() => expect(rows(wrapper)).toHaveLength(1))
    expect(cursors.at(-1)).toBe('cursor-1')
    expect(rows(wrapper)[0]).toMatch(/^1\b/)
    expect(document.activeElement?.id).toBe('responses-list')
    expect(() => button('Older answers')).toThrow()

    await button('Newer answers').trigger('click')
    await vi.waitFor(() => expect(rows(wrapper)).toHaveLength(2))
    expect(cursors.at(-1)).toBe('')
    expect(rows(wrapper)[0]).toMatch(/^3\b/)
    expect(document.activeElement?.id).toBe('responses-list')
  })

  it('steps to the next response in the reader', async () => {
    pages = { '': { ids: [other(1), other(2)], total: 2, newer: 0, next: null } }
    const wrapper = await mount()
    await openFirst(wrapper)
    expect(reader().text()).toContain('1 of 2 shown')
    expect(button('Newer').attributes('disabled')).toBeDefined()
    await button('Older').trigger('click')
    await vi.waitFor(() => expect(reader().text()).toContain('2 of 2 shown'))
    expect(page().find('[role="dialog"]').text()).toContain('Response 1')
  })

  it('stays closed when it is closed while the next response is still loading (Theo, #403)', async () => {
    pages = { '': { ids: [other(1), other(2)], total: 2, newer: 0, next: null } }
    const wrapper = await mount()
    await openFirst(wrapper)
    let release = () => {}
    gate = new Promise((done) => (release = done))
    await button('Older').trigger('click')
    await page().find('[role="dialog"] [data-slot="close"]').trigger('click')
    await vi.waitFor(() => expect(reader().exists()).toBe(false))
    release()
    gate = null
    await flushPromises()
    await new Promise((done) => setTimeout(done, 50))
    expect(reader().exists()).toBe(false)
    for (const read of wrapper.findAll('.forms-responses__read button'))
      expect(read.attributes('disabled')).toBeUndefined()
  })

  it('steps back a page when the last answer on a later page goes, rather than saying there are none (Robin)', async () => {
    pages = {
      '': { ids: [other(1)], total: 2, newer: 0, next: 'cursor-1' },
      'cursor-1': { ids: [RESPONSE_ID], total: 2, newer: 1, next: null },
    }
    const wrapper = await mount()
    await button('Older answers').trigger('click')
    await vi.waitFor(() => expect(rows(wrapper)[0]).toMatch(/^1\b/))
    await openFirst(wrapper)
    // Once deleted, the later page is empty and the newest page holds the one answer left.
    pages = {
      '': { ids: [other(1)], total: 1, newer: 0, next: null },
      'cursor-1': { ids: [], total: 1, newer: 1, next: null },
    }
    await button('Delete now').trigger('click')
    await button('Yes, delete them').trigger('click')
    await vi.waitFor(() => expect(cursors.at(-1)).toBe(''))
    await vi.waitFor(() => expect(rows(wrapper)).toHaveLength(1))
    expect(wrapper.text()).not.toContain('No answers have been received yet.')
  })
})
