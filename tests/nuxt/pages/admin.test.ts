import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { clearNuxtData } from '#imports'
import axe from 'axe-core'
import { defineEventHandler, setResponseStatus } from 'h3'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AdminHome from '../../../app/pages/admin/index.vue'

// The admin home (#32), the dashboard's overview: numbers for applications, reviews and say hello
// messages, each opening its area (#321), and, for the safeguarding lead and deputy only, a band
// for what has been passed to safeguarding (#93). Then quick actions, each following its
// permission; the sidebar is the way into every other area. Made-up data only.
let unopened: number | 'unknown' | null
let permissions: string[]
/** Whether the person still has a passkey to set up (D33). */
let setUpPasskey: boolean
/** How many times the counts were asked for, and whether the forms list fails. */
let countRequests = 0
let formsFail = false
let reviewsFail = false
/** Made-up arrival times, a few days back from now. */
const daysAgo = (days: number) => Math.floor(Date.now() / 1000) - days * 86_400 - 60
let reviewsWaiting: { done: boolean; receivedAt: number }[]

beforeEach(() => {
  // Each test asks again, rather than reusing the first test's answer.
  clearNuxtData('admin:me')
  clearNuxtData('admin:forms')
  clearNuxtData('admin:reviews')
  unopened = null
  permissions = ['submissions.read']
  setUpPasskey = true
  countRequests = 0
  formsFail = false
  reviewsFail = false
  reviewsWaiting = [
    { done: false, receivedAt: daysAgo(1) },
    { done: true, receivedAt: daysAgo(9) },
  ]
})

registerEndpoint('/api/admin/me', {
  method: 'GET',
  handler: defineEventHandler(() => ({
    ok: true,
    permissions,
    safeguardingUnopened: unopened,
    setUpPasskey,
  })),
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
          oldestWaitingAt: daysAgo(2),
          unreplied: 3,
          oldestUnrepliedAt: daysAgo(5),
        },
        {
          id: 'a',
          slug: 'sample-form',
          status: 'open',
          liveVersion: 1,
          purpose: 'trustee_application',
          kept: 3,
          waiting: 2,
          oldestWaitingAt: daysAgo(4),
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
    return { ok: true, reviews: reviewsWaiting }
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
  it('has one heading and a number for applications, reviews and say hello messages', async () => {
    permissions = ['forms.edit', 'submissions.read']
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    expect(page.findAll('h1').map((h) => h.text())).toEqual(['Overview'])
    // The numbers first, waiting things before kept ones, then the quick actions.
    expect(hrefs(page)).toEqual([
      '/admin/applications',
      '/admin/forms/reviews',
      '/admin/hello',
      // The quick action opens the panel to open applications, not just the list (D16).
      '/admin/applications?open=1',
      '/admin/passkey',
    ])
    // Each number says what it counts and, when something waits, how long the oldest has.
    await vi.waitFor(() => expect(linkTo(page, '/admin/hello')).toMatch(/\d/))
    expect(linkTo(page, '/admin/applications')).toMatch(
      /^Applications\s*2\s*Waiting for a decision\s*Oldest waiting 4 days$/,
    )
    expect(linkTo(page, '/admin/forms/reviews')).toMatch(
      /^Reviews\s*1\s*Waiting for your vote or marks\s*Oldest waiting 1 day$/,
    )
    // Say hello counts the messages waiting for a reply, not the ones kept (D31).
    expect(linkTo(page, '/admin/hello')).toMatch(
      /^Say hello\s*3\s*Waiting for a reply\s*Oldest waiting 5 days$/,
    )
    const hello = page.findAll('a').find((a) => a.attributes('href') === '/admin/hello')
    expect(hello?.classes()).toContain('admin-tile--urgent')
    const waiting = page.findAll('a').find((a) => a.attributes('href') === '/admin/forms/reviews')
    expect(waiting?.classes()).toContain('admin-tile--urgent')
    // The other areas are not listed again: the sidebar has them.
    expect(page.text()).not.toContain('Everything else')
    expect(page.text()).toContain('Every other area is in the menu.')
    page.unmount()
  })

  it('says all caught up, quietly, when nothing waits', async () => {
    permissions = ['submissions.read']
    reviewsWaiting = [{ done: true, receivedAt: daysAgo(3) }]
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    await vi.waitFor(() => expect(linkTo(page, '/admin/forms/reviews')).toMatch(/\d/))
    expect(linkTo(page, '/admin/forms/reviews')).toMatch(
      /^Reviews\s*0\s*Waiting for your vote or marks\s*All caught up$/,
    )
    const tile = page.findAll('a').find((a) => a.attributes('href') === '/admin/forms/reviews')
    expect(tile?.classes()).not.toContain('admin-tile--urgent')
    page.unmount()
  })

  it('offers setting up a passkey only to someone who has none yet (D33)', async () => {
    permissions = []
    setUpPasskey = false
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    expect(hrefs(page)).toEqual([])
    expect(page.text()).not.toContain('Set up a passkey')
    page.unmount()
  })

  it('says arrived today for something that arrived today', async () => {
    permissions = ['submissions.read']
    reviewsWaiting = [{ done: false, receivedAt: daysAgo(0) }]
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    await vi.waitFor(() => expect(linkTo(page, '/admin/forms/reviews')).toMatch(/\d/))
    expect(linkTo(page, '/admin/forms/reviews')).toContain('Oldest arrived today')
    page.unmount()
  })

  it('shows the areas and quick actions only to someone who may use them (#322)', async () => {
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

  it('offers adding a person, creating a group and finding a volunteer by permission', async () => {
    permissions = ['people.read', 'people.invite', 'groups.manage', 'directory.read']
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    expect(hrefs(page)).toEqual([
      '/admin/people/new',
      // Straight to the form for a new group, not the list (D16).
      '/admin/groups?new=1',
      '/admin/directory',
      '/admin/passkey',
    ])
    expect(linkTo(page, '/admin/people/new')).toBe('Add a person')
    expect(linkTo(page, '/admin/groups?new=1')).toBe('Add a group')
    expect(linkTo(page, '/admin/directory')).toBe('Find a volunteer')
    page.unmount()
  })

  it('offers no quick action the person may not use (Theo, #388)', async () => {
    // People and the directory readable, but no right to add people or manage groups.
    permissions = ['people.read', 'directory.read']
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    expect(hrefs(page)).toEqual(['/admin/directory', '/admin/passkey'])
    expect(page.text()).not.toContain('Add a person')
    expect(page.text()).not.toContain('Add a group')
    // Nor any band or tile: those follow their own permissions (Ezra, #388).
    expect(page.find('section.admin-band').exists()).toBe(false)
    expect(page.findAll('.admin-tile')).toHaveLength(0)
    page.unmount()
  })

  it('says there is nothing here for a role with no area yet', async () => {
    permissions = []
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    expect(hrefs(page)).toEqual(['/admin/passkey'])
    expect(page.text()).toContain("There's nothing here for your role yet.")
    // Not beside the line it would contradict (D17).
    expect(page.text()).not.toContain('Every other area is in the menu.')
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
    expect(linkTo(page, '/admin/hello')).toMatch(/^Say hello\s*Couldn't load the number$/)
    expect(linkTo(page, '/admin/applications')).toMatch(/^Applications\s*Couldn't load the number$/)
    page.unmount()
  })

  it('gives the safeguarding lead a band of its own, without saying there is nothing', async () => {
    permissions = ['safeguarding.read']
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    const band = page.find('section.admin-band')
    expect(band.exists()).toBe(true)
    expect(band.text()).toContain('Only the safeguarding lead and deputy see this.')
    expect(page.findAll('.admin-tile')).toHaveLength(0)
    expect(page.text()).not.toContain('nothing here')
    page.unmount()
  })

  it('makes the band stand out, with how many wait unopened', async () => {
    unopened = 2
    permissions = ['safeguarding.read']
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    const band = page.find('section.admin-band')
    expect(band.classes()).toContain('admin-band--waiting')
    expect(band.find('h2').text()).toBe("2 safeguarding items haven't been opened")
    expect(linkTo(page, '/admin/safeguarding')).toBe('Open safeguarding')
    page.unmount()
  })

  it('keeps the band quiet when nothing waits', async () => {
    unopened = 0
    permissions = ['safeguarding.read']
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    const band = page.find('section.admin-band')
    expect(band.classes()).not.toContain('admin-band--waiting')
    expect(band.find('h2').text()).toBe('Nothing new in safeguarding')
    page.unmount()
  })

  it('keeps the link, and says so, when the count could not be checked', async () => {
    unopened = 'unknown'
    permissions = ['safeguarding.read']
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    expect(page.find('section.admin-band h2').text()).toBe(
      "Couldn't check safeguarding for items not yet opened",
    )
    expect(linkTo(page, '/admin/safeguarding')).toBe('Open safeguarding')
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
