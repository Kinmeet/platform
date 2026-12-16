import { nextTick } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { defineEventHandler, setResponseStatus } from 'h3'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Safeguarding from '../../../app/pages/admin/safeguarding/index.vue'

// The acting safeguarding lead's casework (#93; design D, 16 December 2026), against mocked admin
// routes. Made-up data only. The open item is in a slide-over, which is drawn at the end of the
// document, so what it shows is read from the whole document.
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
    return {
      ok: true,
      items: [
        { id: ITEM, handedOverAt: 1_798_000_600, opened: false, status: 'new', lastNoteAt: null },
      ],
      numbers: { from: 1_790_812_800, to: 1_798_761_600, passedOn: 1, open: 1, closed: 0 },
    }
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
        status: 'new',
        notes: [],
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

registerEndpoint(`/api/admin/safeguarding/${ITEM}/notes`, {
  method: 'POST',
  handler: defineEventHandler((event) => {
    setResponseStatus(event, 403)
    return { ok: false, error: 'step_up_required' }
  }),
})

const PICK = 'table button'
const everything = () => document.body.textContent ?? ''

async function mount() {
  const page = await mountSuspended(Safeguarding, { attachTo: document.body })
  wrappers.push(page)
  await flushPromises()
  return page
}

describe('the safeguarding lead’s view', () => {
  it('lists items with where each is up to, without their content until one is opened', async () => {
    const page = await mount()
    expect(page.findAll('h1').map((h) => h.text())).toEqual(['Safeguarding'])
    const row = page.get('tbody tr')
    expect(row.text()).toContain('#1')
    expect(row.text()).toContain('New')
    expect(row.text()).toContain('Not yet opened')
    expect(row.text()).toContain('None yet')
    expect(page.get(PICK).text()).toContain('Open item 1')
    expect(page.text()).toContain('1 new, 0 being handled')
    expect(page.text()).toContain('What the board sees')
    expect(everything()).not.toContain(DISCLOSURE)
    expect(opens).toBe(0)
  })

  it('opens an item in a slide-over, shows what was sent, and moves focus into it', async () => {
    const page = await mount()
    await page.get(PICK).trigger('click')
    await flushPromises()
    expect(opens).toBe(1)
    const dialog = document.querySelector('[role="dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog!.textContent).toContain(DISCLOSURE)
    expect(dialog!.textContent).toContain('Anything else?')
    expect(dialog!.textContent).toContain('/f/sample-form')
    expect(dialog!.textContent).toContain('test.fox@example.org')
    expect(dialog!.textContent).toContain('Passed on by')
    expect(dialog!.textContent).toContain('Test Organiser')
    expect(Array.from(dialog!.querySelectorAll('h4')).map((h) => h.textContent)).toContain(
      'Emails with them',
    )
    expect(dialog!.textContent).toContain('Kinmeet replied, ')
    expect(dialog!.textContent).toContain('A made-up reply from us.')
    expect(page.get('tbody tr').text()).not.toContain('Not yet opened')
    expect(dialog!.contains(document.activeElement)).toBe(true)
  })

  it('shows no "Passed on by" for an item from before it was recorded (#117)', async () => {
    withHander = false
    const page = await mount()
    await page.get(PICK).trigger('click')
    await flushPromises()
    expect(everything()).toContain(DISCLOSURE)
    expect(everything()).not.toContain('Passed on by')
  })

  it('sends one request for a double click, since each opening is recorded', async () => {
    let release!: () => void
    slow = new Promise((done) => (release = done))
    const page = await mount()
    const pick = page.get(PICK)
    await pick.trigger('click')
    await pick.trigger('click')
    // The button stays focusable while it works, so focus isn't lost; it says it's busy instead.
    expect(pick.attributes('aria-busy')).toBe('true')
    release()
    await flushPromises()
    expect(opens).toBe(1)
  })

  it('warns a minute before closing an idle item, and keeps it open when asked', async () => {
    const page = await mount()
    await page.get(PICK).trigger('click')
    await flushPromises()
    vi.useFakeTimers()
    try {
      // Opening started the timers with real time; use starts them again on fake time.
      document
        .querySelector('[role="dialog"] textarea')!
        .dispatchEvent(new Event('focusin', { bubbles: true }))
      vi.advanceTimersByTime(4 * 60 * 1000 + 1)
      await nextTick()
      const alert = document.querySelector('[role="dialog"] [role="alert"]')!
      expect(alert.textContent).toContain('This will close in a minute')
      const keep = [...alert.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Keep it open'),
      )!
      keep.click()
      vi.advanceTimersByTime(4 * 60 * 1000)
      await nextTick()
      expect(everything()).toContain(DISCLOSURE)
      vi.advanceTimersByTime(60 * 1000 + 1)
      await nextTick()
      expect(everything()).not.toContain(DISCLOSURE)
      // The close is said on the page, which the slide-over no longer hides.
      expect(page.get('[role="status"]').text()).toContain(
        'Item 1 was closed after 5 minutes without use.',
      )
    } finally {
      vi.useRealTimers()
    }
    // Focus goes back to the button the item was opened from.
    await vi.waitFor(() => expect(document.activeElement).toBe(page.get(PICK).element))
  })

  it('keeps the note and offers the passkey check here when it has run out', async () => {
    const page = await mount()
    await page.get(PICK).trigger('click')
    await flushPromises()
    const field = document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')!
    field.value = 'A made-up note.'
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    const add = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
      (b) => b.textContent?.includes('Add note'),
    )!
    add.click()
    const dialog = document.querySelector('[role="dialog"]')!
    await vi.waitFor(() => expect(dialog.textContent).toContain('Your passkey check has run out'))
    // The check opens on this page (#377), so the note is still there to send again.
    expect(
      [...dialog.querySelectorAll('button')].some(
        (b) => b.textContent?.trim() === "Confirm it's you",
      ),
    ).toBe(true)
    expect(field.value).toBe('A made-up note.')
  })

  it('moves focus to the note when it is empty, so the error is read out', async () => {
    const page = await mount()
    await page.get(PICK).trigger('click')
    await flushPromises()
    const add = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
      (b) => b.textContent?.includes('Add note'),
    )!
    add.click()
    await flushPromises()
    const field = document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')!
    expect(document.activeElement).toBe(field)
    const described = (field.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ')
    expect(described).toContain('Write the note first.')
  })

  it('shows a gate with the way to confirm, and nothing else, before a passkey check', async () => {
    listRefusal = { status: 403, error: 'step_up_required' }
    const page = await mount()
    // The re-check opens here, in the passkey modal (mounted in app.vue, #377), not a link away.
    expect(page.find('a[href^="/api/auth/sign-in"]').exists()).toBe(false)
    expect(page.findAll('button').some((b) => b.text() === "Confirm it's you")).toBe(true)
    expect(page.find('table').exists()).toBe(false)
    // The gate is a step, not an error.
    expect(page.find('[role="alert"]').exists()).toBe(false)
  })

  it('tells anyone else the page is for the lead and deputy only', async () => {
    listRefusal = { status: 403, error: 'forbidden' }
    const page = await mount()
    expect(page.text()).toContain('Only the safeguarding lead and deputy')
    expect(page.text()).not.toContain('Only the lead and deputy can open them.')
    expect(page.find('table').exists()).toBe(false)
  })

  it('says so when an item can’t be opened, and shows nothing from it', async () => {
    itemRefusal = { status: 503, error: 'unavailable' }
    const page = await mount()
    await page.get(PICK).trigger('click')
    await flushPromises()
    expect(page.text()).toContain("can't be opened just now")
    // One click, one opening: a failed open is not retried, because each is audited.
    expect(opens).toBe(1)
    expect(everything()).not.toContain(DISCLOSURE)
  })

  it('has no automatically detectable WCAG 2.2 AA failures, apart from contrast', async () => {
    const page = await mount()
    const scan = (root: Element) =>
      axe.run(root, {
        runOnly: {
          type: 'tag',
          values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
        },
        // happy-dom has no layout, so contrast is checked in the signed-in browser scan instead.
        rules: { 'color-contrast': { enabled: false } },
      })
    expect((await scan(page.element as Element)).violations.map((v) => v.id)).toEqual([])
    // With the slide-over open, the page behind is hidden from screen readers on purpose, so the
    // open item is scanned on its own.
    await page.get(PICK).trigger('click')
    await flushPromises()
    const dialog = document.querySelector('[role="dialog"]')!
    expect((await scan(dialog)).violations.map((v) => v.id)).toEqual([])
  })
})
