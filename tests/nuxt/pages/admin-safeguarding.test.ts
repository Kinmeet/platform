import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { defineEventHandler, setResponseStatus } from 'h3'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Safeguarding from '../../../app/pages/admin/safeguarding/index.vue'

// The acting safeguarding lead's view (#93), against mocked admin routes. Made-up data only.
const ITEM = '00000000-0000-4000-8000-00000000a5a1'
const DISCLOSURE = 'A made-up disclosure for a test.'

let listRefusal: { status: number; error: string } | null
let itemRefusal: { status: number; error: string } | null
let opens: number
let slow: Promise<void> | null
let withHander: boolean
let wrappers: { unmount: () => void }[] = []

beforeEach(() => {
  listRefusal = null
  itemRefusal = null
  opens = 0
  slow = null
  withHander = true
})
afterEach(() => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers = []
})

registerEndpoint('/api/admin/safeguarding', {
  method: 'GET',
  handler: defineEventHandler((event) => {
    if (listRefusal) {
      setResponseStatus(event, listRefusal.status)
      return { ok: false, error: listRefusal.error }
    }
    return { ok: true, items: [{ id: ITEM, handedOverAt: 1_798_000_600, opened: false }] }
  }),
})
registerEndpoint(`/api/admin/safeguarding/${ITEM}`, {
  method: 'GET',
  handler: defineEventHandler(async (event) => {
    opens++
    if (slow) await slow
    if (itemRefusal) {
      setResponseStatus(event, itemRefusal.status)
      return { ok: false, error: itemRefusal.error }
    }
    return {
      ok: true,
      item: {
        id: ITEM,
        sourceForm: 'form',
        receivedAt: 1_798_000_000,
        handedOverAt: 1_798_000_600,
        ...(withHander ? { handedOverBy: { id: 'mail:usr_test', name: 'Test Organiser' } } : {}),
        content: JSON.stringify({
          form: 'sample-form',
          version: 2,
          address: 'test.fox@example.org',
          answers: [{ question: 'Anything else?', answer: DISCLOSURE }],
          // A say hello reply that went across with it (#411).
          mail: [{ direction: 'out', at: 1_798_000_300, text: 'A made-up reply from us.' }],
        }),
      },
    }
  }),
})

async function mount() {
  const page = await mountSuspended(Safeguarding, { attachTo: document.body })
  wrappers.push(page)
  await flushPromises()
  return page
}

describe('the safeguarding lead’s view', () => {
  it('lists items without their content until one is opened', async () => {
    const page = await mount()
    expect(page.findAll('h1').map((h) => h.text())).toEqual(['Safeguarding'])
    const pick = page.get('.forms-responses__list button')
    expect(pick.text()).toContain('Item 1, passed on')
    expect(pick.text()).toContain('Not yet opened')
    expect(page.text()).not.toContain(DISCLOSURE)
    expect(opens).toBe(0)
  })

  it('opens an item, shows what was sent, and moves focus to it', async () => {
    const page = await mount()
    await page.get('.forms-responses__list button').trigger('click')
    await flushPromises()
    expect(opens).toBe(1)
    expect(page.text()).toContain(DISCLOSURE)
    expect(page.text()).toContain('Anything else?')
    expect(page.text()).toContain('/f/sample-form')
    expect(page.text()).toContain('test.fox@example.org')
    expect(page.text()).toContain('Passed on by')
    expect(page.text()).toContain('Test Organiser')
    expect(page.findAll('h3').map((h) => h.text())).toContain('Emails with them')
    expect(page.text()).toContain('Kinmeet replied, ')
    expect(page.text()).toContain('A made-up reply from us.')
    expect(page.get('.forms-responses__list button').text()).toContain('Opened')
    expect(document.activeElement?.id).toBe('safeguarding-item')
  })

  it('shows no "Passed on by" for an item from before it was recorded (#117)', async () => {
    withHander = false
    const page = await mount()
    await page.get('.forms-responses__list button').trigger('click')
    await flushPromises()
    expect(page.text()).toContain(DISCLOSURE)
    expect(page.text()).not.toContain('Passed on by')
  })

  it('sends one request for a double click, since each opening is recorded', async () => {
    let release!: () => void
    slow = new Promise((done) => (release = done))
    const page = await mount()
    const pick = page.get('.forms-responses__list button')
    await pick.trigger('click')
    await pick.trigger('click')
    expect(page.text()).toContain('Opening…')
    expect(pick.attributes('disabled')).toBeDefined()
    release()
    await flushPromises()
    expect(opens).toBe(1)
  })

  it('asks for a passkey check when one is needed, on this page (#377)', async () => {
    listRefusal = { status: 403, error: 'step_up_required' }
    const page = await mount()
    expect(page.text()).toContain('Confirm it')
    // The re-check opens here, in the passkey modal (mounted in app.vue), rather than a link away.
    expect(page.find('a[href^="/api/auth/sign-in"]').exists()).toBe(false)
    expect(page.findAll('button').some((b) => b.text() === "Confirm it's you")).toBe(true)
  })

  it('tells anyone else the page is for the lead and deputy only', async () => {
    listRefusal = { status: 403, error: 'forbidden' }
    const page = await mount()
    expect(page.text()).toContain('Only the safeguarding lead and deputy')
    expect(page.find('.forms-responses__list').exists()).toBe(false)
  })

  it('says so when an item can’t be opened, and shows nothing from it', async () => {
    itemRefusal = { status: 503, error: 'unavailable' }
    const page = await mount()
    await page.get('.forms-responses__list button').trigger('click')
    await flushPromises()
    expect(page.text()).toContain("can't be opened just now")
    // One click, one opening: a failed open is not retried, because each is audited.
    expect(opens).toBe(1)
    expect(page.text()).not.toContain(DISCLOSURE)
  })

  it('has no automatically detectable WCAG 2.2 AA failures, apart from contrast', async () => {
    const page = await mount()
    await page.get('.forms-responses__list button').trigger('click')
    await flushPromises()
    const results = await axe.run(page.element as Element, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      // happy-dom has no layout, so contrast is checked in the signed-in browser scan instead.
      rules: { 'color-contrast': { enabled: false } },
    })
    expect(results.violations.map((v) => v.id)).toEqual([])
  })
})
