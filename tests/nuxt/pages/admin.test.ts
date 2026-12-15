import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { clearNuxtData } from '#imports'
import axe from 'axe-core'
import { defineEventHandler } from 'h3'
import { beforeEach, describe, expect, it } from 'vitest'
import AdminHome from '../../../app/pages/admin/index.vue'

// The admin home (#32): the ADR-0010 lists of messages and applications are gone (ADR-0011
// phase 4b), so it links to the forms, where each form's responses are read, and, for the
// safeguarding lead and deputy, to what has been passed to safeguarding (#93).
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
  it('has one heading and links to the forms, the reviews waiting and setting up a passkey', async () => {
    const page = await mountSuspended(AdminHome)
    await flushPromises()
    expect(page.findAll('h1').map((h) => h.text())).toEqual(['Admin'])
    const links = page.findAll('a')
    expect(links.map((link) => link.text())).toEqual(['Forms', 'Reviews', 'Set up a passkey'])
    expect(links.map((link) => link.attributes('href'))).toEqual([
      '/admin/forms',
      '/admin/forms/reviews',
      '/admin/passkey',
    ])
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
