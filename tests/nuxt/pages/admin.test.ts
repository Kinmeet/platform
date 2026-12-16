import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { clearNuxtData } from '#imports'
import axe from 'axe-core'
import { defineEventHandler, setResponseStatus } from 'h3'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AdminHome from '../../../app/pages/admin/index.vue'

// The admin home (#32), the dashboard's overview: it links to say hello messages and to
// applications, each a place of its own though one forms engine runs both (#321), and, for the
// safeguarding lead and deputy, to what has been passed to safeguarding (#93). Each of those is a
// number that opens its area; the other areas are a list below. Made-up data only.
let unopened: number | 'unknown' | null
let permissions: string[]
/** How many times the counts were asked for, and whether the forms list fails. */
let countRequests = 0
let formsFail = false
let reviewsFail = false

beforeEach(() => {
  // Each test asks again, rather than reusing the first test's answer.
  clearNuxtData('admin:me')
  clearNuxtData('admin:forms')
  clearNuxtData('admin:reviews')
  unopened = null
  permissions = ['submissions.read']
  countRequests = 0
  formsFail = false
  reviewsFail = false
})

registerEndpoint('/api/admin/me', {
  method: 'GET',
  handler: defineEventHandler(() => ({ ok: true, permissions, safeguardingUnopened: unopened })),
})
// Counts only: two made-up forms, one in each area, and two reviews, one of them done.
registerEndpoint('/api/admin/f', {
  method: 'GET',
  handler: defineEventHandler((event) => {
    countRequests += 1
    if (formsFail) {
      setResponseStatus(event, 500)
      return { ok: false, error: 'server' }
    }
    return {
      ok: true,
      canCreate: false,
      forms: [
        {
          id: 'h',
          slug: 'sample-hello',
          status: 'open',
          liveVersion: 1,
          purpose: 'say_hello',
          kept: 4,
          waiting: 4,
        },
        {
          id: 'a',
          slug: 'sample-form',
          status: 'open',
          liveVersion: 1,
          purpose: 'trustee_application',
          kept: 3,
          waiting: 2,
        },
      ],
    }
  }),
})
registerEndpoint('/api/admin/f/reviews', {
  method: 'GET',
  handler: defineEventHandler((event) => {
    countRequests += 1
    if (reviewsFail) {
      setResponseStatus(event, 500)
      return { ok: false, error: 'server' }
    }
    return { ok: true, reviews: [{ done: false }, { done: true }] }
  }),
})

/** Where each link on the page goes, in order. */
const hrefs = (page: {
  findAll: (s: string) => { attributes: (n: string) => string | undefined }[]
}) => page.findAll('a').map((a) => a.attributes('href'))
/** The words of the link to one address. */
const linkTo = (
  page: {
    findAll: (s: string) => { attributes: (n: string) => string | undefined; text: () => string }[]
  },
  to: string,
) =>
  page
    .findAll('a')
    .find((a) => a.attributes('href') === to)
    ?.text()

describe('the admin home', () => {
  it('has one heading and links to say hello messages, applications and reviews, not to all forms', async () => {
    permissions = ['forms.edit', 'submissions.read']
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    expect(page.findAll('h1').map((h) => h.text())).toEqual(['Overview'])
    expect(hrefs(page)).toEqual([
      '/admin/hello',
      '/admin/applications',
      '/admin/forms/reviews',
      '/admin/passkey',
    ])
    // Each number says what it counts: messages kept, applications waiting, reviews not done.
    await vi.waitFor(() => expect(linkTo(page, '/admin/hello')).toMatch(/\d/))
    expect(linkTo(page, '/admin/hello')).toMatch(/^Say hello messages\s*4\s*Messages kept$/)
    expect(linkTo(page, '/admin/applications')).toMatch(
      /^Applications\s*2\s*Waiting for a decision$/,
    )
    expect(linkTo(page, '/admin/forms/reviews')).toMatch(/^Reviews\s*1\s*Waiting for your review$/)
    // The other areas have their help line.
    expect(linkTo(page, '/admin/passkey')).toContain('Get ready to sign in here with a passkey')
    page.unmount()
  })

  it('shows the area links only to someone who may use them (#322)', async () => {
    // The central team read responses but can't list the forms yet (#325). They may still be
    // asked to review, so the reviews waiting for them follow `submissions.read`, as the
    // route does (#196).
    permissions = ['submissions.read']
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    expect(hrefs(page)).toEqual(['/admin/forms/reviews', '/admin/passkey'])
    expect(page.text()).not.toContain('nothing here')
    page.unmount()
  })

  it('says there is nothing here for a role with no area yet', async () => {
    permissions = []
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    expect(hrefs(page)).toEqual(['/admin/passkey'])
    expect(page.text()).toContain("There's nothing here for your role yet.")
    page.unmount()
  })

  it('asks for no count the person may not read (Kit, #372)', async () => {
    for (const [held, links] of [
      [['safeguarding.read'], ['/admin/safeguarding', '/admin/passkey']],
      [[], ['/admin/passkey']],
    ] as const) {
      clearNuxtData('admin:me')
      permissions = [...held]
      const page = await mountSuspended(AdminHome)
      await flushPromises()
      expect(hrefs(page)).toEqual(links)
      expect(countRequests).toBe(0)
      page.unmount()
    }
  })

  it('keeps the reviews link, and says so, when its number could not be loaded', async () => {
    permissions = ['submissions.read']
    reviewsFail = true
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    await vi.waitFor(() => expect(linkTo(page, '/admin/forms/reviews')).toContain("Couldn't"))
    expect(linkTo(page, '/admin/forms/reviews')).toMatch(/^Reviews\s*Couldn't load the number$/)
    page.unmount()
  })

  it("keeps a tile's link, and says so, when its number could not be loaded (Kit, #372)", async () => {
    permissions = ['forms.edit']
    formsFail = true
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    await vi.waitFor(() => expect(linkTo(page, '/admin/hello')).toContain("Couldn't"))
    expect(linkTo(page, '/admin/hello')).toMatch(/^Say hello messages\s*Couldn't load the number$/)
    expect(linkTo(page, '/admin/applications')).toMatch(/^Applications\s*Couldn't load the number$/)
    page.unmount()
  })

  it('shows the safeguarding lead only safeguarding, without saying there is nothing', async () => {
    permissions = ['safeguarding.read']
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    expect(hrefs(page)).toEqual(['/admin/safeguarding', '/admin/passkey'])
    expect(page.text()).not.toContain('nothing here')
    page.unmount()
  })

  it('links the safeguarding lead to safeguarding, with how many wait unopened', async () => {
    unopened = 2
    permissions = ['safeguarding.read']
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    expect(linkTo(page, '/admin/safeguarding')).toMatch(/^Safeguarding\s*2\s*Not yet opened$/)
    page.unmount()
  })

  it('shows a nought, not a warning, when nothing waits', async () => {
    unopened = 0
    permissions = ['safeguarding.read']
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    expect(linkTo(page, '/admin/safeguarding')).toMatch(/^Safeguarding\s*0\s*Not yet opened$/)
    page.unmount()
  })

  it('keeps the link, and says so, when the count could not be checked', async () => {
    unopened = 'unknown'
    permissions = ['safeguarding.read']
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    expect(linkTo(page, '/admin/safeguarding')).toMatch(
      /^Safeguarding\s*Couldn't check for items not yet opened$/,
    )
    page.unmount()
  })

  it('has no automatically detectable WCAG 2.2 AA failures, apart from contrast', async () => {
    const page = await mountSuspended(AdminHome, { attachTo: document.body })
    const results = await axe.run(page.element as Element, {
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      },
      // happy-dom has no layout, so contrast is checked in the signed-in browser scan instead.
      rules: { 'color-contrast': { enabled: false } },
    })
    expect(results.violations.map((v) => v.id)).toEqual([])
    page.unmount()
  })
})
