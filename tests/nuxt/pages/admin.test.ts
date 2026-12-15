import { mountSuspended } from '@nuxt/test-utils/runtime'
import axe from 'axe-core'
import { describe, expect, it } from 'vitest'
import AdminHome from '../../../app/pages/admin/index.vue'

// The admin home (#32): the ADR-0010 lists of messages and applications are gone (ADR-0011
// phase 4b), so it links to the forms, where each form's responses are read.
describe('the admin home', () => {
  it('has one heading and links to the forms', async () => {
    const page = await mountSuspended(AdminHome)
    expect(page.findAll('h1').map((h) => h.text())).toEqual(['Admin'])
    const link = page.get('a')
    expect(link.text()).toBe('Forms')
    expect(link.attributes('href')).toBe('/admin/forms')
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
