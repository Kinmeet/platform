import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { clearNuxtData, useAdminArea, useRouter } from '#imports'
import { defineEventHandler, setResponseStatus } from 'h3'
import axe from 'axe-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, inject, onMounted } from 'vue'
import { UApp } from '#components'
import AdminLayout from '../../../app/layouts/admin.vue'
import { BEFORE_SIGN_OUT, SIGN_OUT_WAIT_MS } from '../../../app/utils/sign-out'
import { SOURCE_CODE_URL } from '../../../shared/site-nav'

// The admin layout (APP-06, #208): the dashboard's sidebar and top bar, against mocked routes.
// Made-up data only.
let signOuts = 0
let permissions: string[] = []
let unopened: number | 'unknown' | null = null
/** Whether the person still has a passkey to set up (D33). */
let setUpPasskey = true
let order: string[] = []
/** What the stand-in page must finish before signing out; each test can swap it. */
const finishes = async () => {
  order.push('flush')
}
let pageWork: () => Promise<void> = finishes
registerEndpoint('/api/admin/me', {
  method: 'GET',
  handler: defineEventHandler(() => ({
    ok: true,
    name: 'Test Organiser',
    address: 'test.organiser@example.org',
    roles: ['secretary'],
    permissions,
    safeguardingUnopened: unopened,
    fresh: false,
    setUpPasskey,
  })),
})
registerEndpoint('/api/auth/sign-out', {
  method: 'POST',
  handler: defineEventHandler((event) => {
    signOuts += 1
    order.push('sign-out')
    // Refused, as the server does when the request is not from our own site.
    setResponseStatus(event, 403)
    return { ok: false, error: 'forbidden' }
  }),
})

let unmount: (() => void) | null = null
afterEach(() => {
  unmount?.()
  unmount = null
  signOuts = 0
  order = []
  pageWork = finishes
  permissions = []
  unopened = null
  setUpPasskey = true
  clearNuxtData('admin:me')
})

/** A page that, like the builder, has work to finish before signing out. */
const PageWithWork = defineComponent({
  setup() {
    onMounted(() => {
      inject(BEFORE_SIGN_OUT, null)?.(() => pageWork())
    })
    return () => h('h1', 'Sample admin page')
  },
})

async function mountLayout(route = '/admin') {
  // Inside the app's own frame, as on the site, so the narrowed sidebar's tooltips have their
  // provider.
  const InApp = defineComponent({
    setup: () => () => h(UApp, null, () => h(AdminLayout, null, () => h(PageWithWork))),
  })
  const wrapper = await mountSuspended(InApp, { route, attachTo: document.body })
  unmount = () => wrapper.unmount()
  await flushPromises()
  return wrapper
}

describe('the admin layout', () => {
  it('says who is signed in and has a Sign out form that posts to sign-out', async () => {
    const wrapper = await mountLayout()
    await vi.waitFor(() => expect(wrapper.text()).toContain('Signed in as Test Organiser'))
    // The address is not shown on every screen; the name is enough to know whose session it is.
    expect(wrapper.text()).not.toContain('test.organiser@example.org')
    const form = wrapper.get('header form')
    expect(form.attributes('method')).toBe('post')
    expect(form.attributes('action')).toBe('/api/auth/sign-out')
    const submit = form.get('button')
    expect(submit.text()).toBe('Sign out')
    expect(submit.attributes('type')).toBe('submit')
    expect(wrapper.get('main#main h1').text()).toBe('Sample admin page')
    // The top bar says where the person is: the overview, as a trail rather than a heading.
    expect(wrapper.get('header nav').attributes('aria-label')).toBe('You are here')
    expect(wrapper.findAll('header h1')).toHaveLength(0)
    // The sidebar's way home, and its one menu.
    expect(wrapper.find('a[href="/"]').exists()).toBe(true)
    expect(wrapper.findAll('nav[aria-label="Admin areas"]')).toHaveLength(1)
    // The same AGPL section 13 sentence and address as the public footer (#260, #274).
    expect(wrapper.get('footer').text()).toContain(
      "This website is open source. You can read and reuse the website's source code (opens another website) under the GNU Affero General Public Licence.",
    )
    // It says it leaves the site, as the public footer's does (A26).
    const source = wrapper
      .findAll('footer a')
      .find((a) => a.text() === "the website's source code (opens another website)")
    expect(source?.attributes('href')).toBe(SOURCE_CODE_URL)
    expect(SOURCE_CODE_URL).toBe('https://github.com/Kinmeet/platform')
  })

  it('lists only the areas the person may open, grouped by what they are for', async () => {
    permissions = ['forms.edit', 'submissions.read', 'people.read']
    const wrapper = await mountLayout()
    await vi.waitFor(() => expect(wrapper.text()).toContain('Applications'))
    const menu = wrapper.get('nav[aria-label="Admin areas"]')
    expect(menu.findAll('a').map((a) => a.attributes('href'))).toEqual([
      '/admin',
      '/admin/hello',
      '/admin/applications',
      '/admin/forms/reviews',
      '/admin/people',
      '/admin/groups',
      '/admin/passkey',
    ])
    // Say hello, applications and safeguarding are areas of their own; there is no forms entry.
    expect(menu.text()).toContain('Inbox')
    expect(menu.text()).toContain('People and groups')
    expect(menu.text()).not.toContain('Safeguarding')
    expect(menu.find('a[href="/admin/forms"]').exists()).toBe(false)
  })

  it('leaves out setting up a passkey for someone who already has one (D33)', async () => {
    permissions = ['people.read']
    setUpPasskey = false
    const wrapper = await mountLayout()
    await vi.waitFor(() => expect(wrapper.text()).toContain('People and groups'))
    const menu = wrapper.get('nav[aria-label="Admin areas"]')
    expect(menu.find('a[href="/admin/passkey"]').exists()).toBe(false)
    // With nothing else in it, the Sign-in group goes too.
    expect(menu.text()).not.toContain('Sign-in')
  })

  it('lists volunteer roles under Website for someone who may edit them (ADR-0020)', async () => {
    permissions = ['volunteer_roles.edit']
    const wrapper = await mountLayout()
    await vi.waitFor(() => expect(wrapper.text()).toContain('Volunteer roles'))
    const menu = wrapper.get('nav[aria-label="Admin areas"]')
    expect(menu.text()).toContain('Website')
    expect(menu.find('a[href="/admin/roles"]').text()).toContain('Volunteer roles')
  })

  it('shows the central team say hello, which needs only submissions.read (Theo, #397)', async () => {
    permissions = ['submissions.read']
    const wrapper = await mountLayout()
    const menu = () => wrapper.get('nav[aria-label="Admin areas"]')
    await vi.waitFor(() => expect(menu().find('a[href="/admin/hello"]').exists()).toBe(true))
    expect(menu().find('a[href="/admin/applications"]').exists()).toBe(false)
  })

  it('shows the safeguarding lead how many items wait unopened, in words as well', async () => {
    permissions = ['safeguarding.read']
    unopened = 3
    const wrapper = await mountLayout()
    const menu = () => wrapper.get('nav[aria-label="Admin areas"]')
    await vi.waitFor(() => expect(menu().text()).toContain('Safeguarding'))
    const link = menu().get('a[href="/admin/safeguarding"]')
    expect(link.text()).toContain('3 not yet opened')
  })

  it('shows no count beside safeguarding when nothing waits or it could not be checked', async () => {
    permissions = ['safeguarding.read']
    for (const value of [0, 'unknown'] as const) {
      unopened = value
      clearNuxtData('admin:me')
      const wrapper = await mountLayout()
      const menu = () => wrapper.get('nav[aria-label="Admin areas"]')
      await vi.waitFor(() => expect(menu().text()).toContain('Safeguarding'))
      expect(menu().get('a[href="/admin/safeguarding"]').text()).toBe('Safeguarding')
      unmount?.()
      unmount = null
    }
  })

  it('narrowed to icons, still names every area and the count (Robin, #372)', async () => {
    permissions = ['forms.edit', 'submissions.read', 'safeguarding.read']
    unopened = 3
    const wrapper = await mountLayout('/admin/hello')
    await vi.waitFor(() => expect(wrapper.text()).toContain('Applications'))
    const toggle = wrapper.get('button[aria-label="Show the menu as icons only"]')
    expect(toggle.attributes('aria-pressed')).toBe('false')
    await toggle.trigger('click')
    await flushPromises()
    expect(toggle.attributes('aria-pressed')).toBe('true')
    const links = wrapper.get('nav[aria-label="Admin areas"]').findAll('a')
    expect(links.map((a) => a.text().replace(/\s+/g, ' ').trim())).toEqual([
      'Overview',
      'Say hello',
      'Applications',
      'Reviews',
      'Safeguarding 3 not yet opened',
      'Passkey',
    ])
    expect(
      links.filter((a) => a.attributes('aria-current') === 'page').map((a) => a.text()),
    ).toEqual(['Say hello'])
  })

  it("lights up the area a form's own page names, and forgets it on leaving", async () => {
    permissions = ['forms.edit']
    const wrapper = await mountLayout('/admin/forms/sample-form')
    await vi.waitFor(() => expect(wrapper.text()).toContain('Applications'))
    const area = useAdminArea()
    area.value = 'applications'
    await flushPromises()
    const trail = () =>
      wrapper
        .get('header nav')
        .findAll('a')
        .map((a) => a.attributes('href'))
    expect(trail()).toEqual(['/admin', '/admin/applications'])
    const current = wrapper
      .get('nav[aria-label="Admin areas"]')
      .findAll('[aria-current="page"]')
      .map((a) => a.attributes('href'))
    expect(current).toEqual(['/admin/applications'])
    // A change to the query alone, such as a page's view or filter, stays in the area (#403).
    await useRouter().push('/admin/forms/sample-form?view=board')
    await flushPromises()
    expect(area.value).toBe('applications')
    await useRouter().push('/admin/passkey')
    await flushPromises()
    expect(area.value).toBeNull()
  })

  it('lists the directory and its org chart, each with its own trail (#234)', async () => {
    permissions = ['directory.read']
    const wrapper = await mountLayout('/admin/directory/org-chart')
    await vi.waitFor(() => expect(wrapper.text()).toContain('Org chart'))
    const menu = wrapper.get('nav[aria-label="Admin areas"]')
    expect(menu.findAll('a').map((a) => a.attributes('href'))).toEqual([
      '/admin',
      '/admin/directory',
      '/admin/directory/org-chart',
      '/admin/passkey',
    ])
    expect(menu.findAll('[aria-current="page"]').map((a) => a.attributes('href'))).toEqual([
      '/admin/directory/org-chart',
    ])
    const trail = wrapper.get('header nav')
    expect(trail.findAll('a').map((a) => a.attributes('href'))).toEqual([
      '/admin',
      '/admin/directory/org-chart',
    ])
  })

  it('marks one area by one rule in both sidebars: its own path or one below it (D2)', async () => {
    permissions = ['directory.read', 'volunteer_roles.edit']
    const current = (wrapper: Awaited<ReturnType<typeof mountLayout>>) =>
      wrapper
        .get('nav[aria-label="Admin areas"]')
        .findAll('[aria-current="page"]')
        .map((a) => a.attributes('href'))
    const narrow = async (wrapper: Awaited<ReturnType<typeof mountLayout>>) => {
      await wrapper.get('button[aria-label="Show the menu as icons only"]').trigger('click')
      await flushPromises()
    }
    for (const [route, marked] of [
      // A role's own page marks Volunteer roles, which marked nothing before.
      ['/admin/roles/00000000-0000-4000-8000-0000000a0001', '/admin/roles'],
      // The org chart sits below the directory's path, but marks only itself.
      ['/admin/directory/org-chart', '/admin/directory/org-chart'],
      // The overview only on its own path.
      ['/admin', '/admin'],
    ] as const) {
      const wrapper = await mountLayout(route)
      await vi.waitFor(() => expect(wrapper.text()).toContain('Org chart'))
      expect(current(wrapper), `${route}, wide`).toEqual([marked])
      await narrow(wrapper)
      expect(current(wrapper), `${route}, narrowed`).toEqual([marked])
      unmount?.()
      unmount = null
    }
  })

  it('shows the trail back to the area of the page', async () => {
    const wrapper = await mountLayout('/admin/people/new')
    const trail = wrapper.get('header nav')
    expect(trail.findAll('a').map((a) => a.attributes('href'))).toEqual(['/admin', '/admin/people'])
  })

  it('says the person is still signed in when signing out is refused, and keeps focus', async () => {
    const wrapper = await mountLayout()
    const submit = wrapper.get('header form button')
    ;(submit.element as HTMLElement).focus()
    await wrapper.get('header form').trigger('submit')
    await vi.waitFor(() => expect(signOuts).toBe(1))
    await vi.waitFor(() =>
      expect(wrapper.get('[role="alert"]').text()).toBe(
        "Signing out didn't work, so you're still signed in. Try again, or close every window of this browser.",
      ),
    )
    expect(wrapper.get('header form button').text()).toBe('Sign out')
    await vi.waitFor(() => expect(document.activeElement).toBe(submit.element))
  })

  it("finishes the page's work before signing out", async () => {
    const wrapper = await mountLayout()
    await wrapper.get('header form').trigger('submit')
    await vi.waitFor(() => expect(signOuts).toBe(1))
    expect(order).toEqual(['flush', 'sign-out'])
  })

  it("still signs out when the page's work never finishes", async () => {
    // A save that hangs on a poor connection must not keep the session open (Nadia, #249).
    pageWork = () => new Promise<void>(() => {})
    const wrapper = await mountLayout()
    const started = Date.now()
    await wrapper.get('header form').trigger('submit')
    await vi.waitFor(() => expect(signOuts).toBe(1), { timeout: SIGN_OUT_WAIT_MS + 2000 })
    expect(Date.now() - started).toBeGreaterThanOrEqual(SIGN_OUT_WAIT_MS - 50)
  }, 10_000)

  it("still signs out when the page's work fails", async () => {
    pageWork = async () => {
      order.push('flush')
      throw new Error('made-up save failure')
    }
    const wrapper = await mountLayout()
    await wrapper.get('header form').trigger('submit')
    await vi.waitFor(() => expect(signOuts).toBe(1))
    expect(order).toEqual(['flush', 'sign-out'])
  })

  it("still signs out when the page's work throws before it starts", async () => {
    pageWork = () => {
      throw new Error('made-up failure')
    }
    const wrapper = await mountLayout()
    await wrapper.get('header form').trigger('submit')
    await vi.waitFor(() => expect(signOuts).toBe(1))
  })

  it('says signing out did not work when a form post comes back refused', async () => {
    const wrapper = await mountLayout('/admin?sign_out=refused')
    expect(wrapper.get('[role="alert"]').text()).toContain("you're still signed in")
    // In the title too, as an alert there on load isn't reliably announced (Robin, #249).
    await vi.waitFor(() => expect(document.title).toMatch(/^Signing out didn't work – /))
  })

  it('has no automatically detectable WCAG 2.2 AA failures, apart from contrast', async () => {
    const wrapper = await mountLayout()
    await vi.waitFor(() => expect(wrapper.text()).toContain('Signed in as Test Organiser'))
    const results = await axe.run(wrapper.element as Element, {
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      },
      // happy-dom has no layout, so contrast is checked in the signed-in browser scan instead.
      rules: { 'color-contrast': { enabled: false } },
    })
    expect(results.violations.map((v) => v.id)).toEqual([])
  })
})
