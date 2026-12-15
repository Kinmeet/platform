import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { clearNuxtData } from '#imports'
import axe from 'axe-core'
import { defineEventHandler } from 'h3'
import { beforeEach, describe, expect, it } from 'vitest'
import AdminHome from '../../../app/pages/admin/index.vue'

// The admin home (#32): it links to say hello messages and to applications, each a place of its
// own though one forms engine runs both (#321), and, for the safeguarding lead and deputy, to what
// has been passed to safeguarding (#93).
let unopened: number | 'unknown' | null
let permissions: string[]

beforeEach(() => {
  // Each test asks again, rather than reusing the first test's answer.
  clearNuxtData('admin:me')
  unopened = null
  permissions = ['submissions.read']
})

registerEndpoint('/api/admin/me', {
  method: 'GET',
  handler: defineEventHandler(() => ({ ok: true, permissions, safeguardingUnopened: unopened })),
})

describe('the admin home', () => {
  it('has one heading and links to say hello messages, applications and reviews, not to all forms', async () => {
    permissions = ['forms.edit', 'submissions.read']
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    expect(page.findAll('h1').map((h) => h.text())).toEqual(['Admin'])
    const links = page.findAll('a')
    expect(links.map((link) => [link.text(), link.attributes('href')])).toEqual([
      ['Say hello messages', '/admin/hello'],
      ['Applications', '/admin/applications'],
      ['Reviews', '/admin/forms/reviews'],
      ['Set up a passkey', '/admin/passkey'],
    ])
    // Each link has its help line.
    expect(page.findAll('li').map((li) => li.find('p').text().length > 0)).toEqual([
      true,
      true,
      true,
      true,
    ])
    page.unmount()
  })

  it('shows the area links only to someone who may use them (#322)', async () => {
    // The central team read responses but can't list the forms yet (#325). They may still be
    // asked to review, so the reviews waiting for them follow `submissions.read`, as the
    // route does (#196).
    permissions = ['submissions.read']
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    expect(page.findAll('a').map((a) => a.text())).toEqual(['Reviews', 'Set up a passkey'])
    expect(page.text()).not.toContain('nothing here')
    page.unmount()
  })

  it('says there is nothing here for a role with no area yet', async () => {
    permissions = []
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    expect(page.findAll('a').map((a) => a.text())).toEqual(['Set up a passkey'])
    expect(page.text()).toContain("There's nothing here for your role yet.")
    page.unmount()
  })

  it('shows the safeguarding lead only safeguarding, without saying there is nothing', async () => {
    permissions = ['safeguarding.read']
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    expect(page.findAll('a').map((a) => a.text())).toEqual(['Set up a passkey', 'Safeguarding'])
    expect(page.text()).not.toContain('nothing here')
    page.unmount()
  })

  it('links the safeguarding lead to safeguarding, with how many wait unopened', async () => {
    unopened = 2
    permissions = ['safeguarding.read']
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    const link = page.findAll('a').find((a) => a.text() === 'Safeguarding')
    expect(link?.attributes('href')).toBe('/admin/safeguarding')
    expect(page.text()).toContain('2 not yet opened')
    page.unmount()
  })

  it('shows no count when nothing waits', async () => {
    unopened = 0
    permissions = ['safeguarding.read']
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    expect(page.text()).toContain('Safeguarding')
    expect(page.text()).not.toContain('not yet opened')
    page.unmount()
  })

  it('keeps the link, and says so, when the count could not be checked', async () => {
    unopened = 'unknown'
    permissions = ['safeguarding.read']
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    expect(page.findAll('a').map((a) => a.text())).toContain('Safeguarding')
    expect(page.text()).toContain("Couldn't check for items not yet opened")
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
