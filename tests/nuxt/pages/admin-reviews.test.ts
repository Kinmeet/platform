import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { clearNuxtData } from '#imports'
import { defineEventHandler } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Reviews from '../../../app/pages/admin/forms/reviews.vue'

// The reviews queue as one table (design option A, 16 December 2026): waiting and done tabs, a
// filter by form, how long each response has waited, and a button that opens the oldest. The
// queue names forms and times only, never an answer. Made-up data only.
const DAY = 86_400
// A fixed clock, so the ages and dates below don't change with the day the tests run.
const now = Math.floor(Date.UTC(2026, 11, 16, 12, 0) / 1000)
const review = (over: Record<string, unknown>) => ({
  formId: 'form-a',
  slug: 'sample-form',
  title: 'Sample form',
  responseId: 'r1',
  receivedAt: now - 10 * DAY,
  openedAt: now - 9 * DAY,
  stage: 'Having a chat',
  mode: 'vote',
  done: false,
  released: false,
  ...over,
})
let reviews: ReturnType<typeof review>[] = []

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now * 1000)
  clearNuxtData('admin:reviews')
  reviews = [
    review({}),
    review({
      formId: 'form-b',
      title: 'Other sample form',
      responseId: 'r2',
      openedAt: now - 60,
      mode: 'scores',
      stage: 'First look',
    }),
    review({ responseId: 'r3', done: true, released: true, openedAt: now - DAY }),
  ]
})

afterEach(() => {
  vi.useRealTimers()
})

registerEndpoint('/api/admin/f/reviews', {
  method: 'GET',
  handler: defineEventHandler(() => ({ ok: true, reviews })),
})

/** Each body row's cells, as the words they show. */
const rowTexts = (page: {
  findAll: (s: string) => { findAll: (s: string) => { text: () => string }[] }[]
}) =>
  page
    .findAll('tbody tr')
    .map((tr) => tr.findAll('th, td').map((c) => c.text().replace(/\s+/g, ' ').trim()))

describe('the reviews queue', () => {
  it('lists what is waiting, oldest first, with how long each has waited', async () => {
    const page = await mountSuspended(Reviews)
    await flushPromises()
    expect(page.findAll('h1').map((h) => h.text())).toEqual(['Reviews'])
    const rows = rowTexts(page)
    expect(rows).toHaveLength(2)
    expect(rows[0]?.[0]).toMatch(/^Sample form Having a chat stage/)
    expect(rows[0]?.[1]).toBe('Vote')
    expect(rows[0]?.[2]).toMatch(/^9 days since 7 December 2026 at 12:00$/)
    expect(rows[1]?.[0]).toMatch(/^Other sample form First look stage/)
    expect(rows[1]?.[1]).toBe('Marks')
    expect(rows[1]?.[2]).toMatch(/^Today since/)
    // The tabs count each list.
    expect(page.text()).toContain('Waiting for you (2)')
    expect(page.text()).toContain('Reviewed, waiting for others (1)')
    page.unmount()
  })

  it('opens the oldest response from its one main button', async () => {
    const page = await mountSuspended(Reviews)
    await flushPromises()
    const oldest = page.findAll('a').find((a) => a.text() === 'Review the oldest')
    expect(oldest?.attributes('href')).toBe('/admin/forms/form-a/responses?response=r1')
    page.unmount()
  })

  it('names the form and time in each link, for screen readers, never an answer', async () => {
    const page = await mountSuspended(Reviews)
    await flushPromises()
    const link = page.find('tbody a')
    expect(link.text()).toMatch(
      /^Review\s+Sample form, Having a chat stage: received 6 December 2026 at 12:00$/,
    )
    page.unmount()
  })

  it('shows a designed empty state when nothing is waiting', async () => {
    reviews = []
    const page = await mountSuspended(Reviews)
    await flushPromises()
    expect(page.text()).toContain('Nothing is waiting for your review')
    expect(page.find('table').exists()).toBe(false)
    expect(page.findAll('a').some((a) => a.text() === 'Review the oldest')).toBe(false)
    page.unmount()
  })

  it('filters by form in the shared "show only" style, counting the tab shown (D30)', async () => {
    const page = await mountSuspended(Reviews)
    await flushPromises()
    const options = () =>
      page.findAll('[role="group"] button').map((b) => ({
        text: b.text().replace(/\s+/g, ' '),
        pressed: b.attributes('aria-pressed'),
      }))
    expect(options()).toEqual([
      { text: '2 All forms', pressed: 'true' },
      { text: '1 Sample form', pressed: 'false' },
      { text: '1 Other sample form', pressed: 'false' },
    ])
    await page
      .findAll('[role="group"] button')
      .find((b) => b.text().includes('Other sample form'))!
      .trigger('click')
    await vi.waitFor(() => expect(rowTexts(page)).toHaveLength(1))
    expect(rowTexts(page)[0]?.[0]).toMatch(/^Other sample form/)
    expect(options()[2]?.pressed).toBe('true')
    page.unmount()
  })

  it('offers no form filter when only one form has reviews', async () => {
    reviews = [review({})]
    const page = await mountSuspended(Reviews)
    await flushPromises()
    expect(page.find('[role="group"]').exists()).toBe(false)
    page.unmount()
  })
})
