import { mountSuspended } from '@nuxt/test-utils/runtime'
import axe from 'axe-core'
import { afterEach, describe, expect, it } from 'vitest'
import { aboutPage } from '../../../shared/pages/about'
import { accessibilityPage } from '../../../shared/pages/accessibility'
import { dataPage } from '../../../shared/pages/data'
import { privacyPage } from '../../../shared/pages/privacy'
import { promisePage } from '../../../shared/pages/promise'
import AboutPage from '../../../app/pages/about.vue'
import AccessibilityPage from '../../../app/pages/accessibility.vue'
import DataPage from '../../../app/pages/how-we-handle-data.vue'
import PrivacyPage from '../../../app/pages/privacy.vue'
import PromisePage from '../../../app/pages/all-ages-promise.vue'

// A draft page as a signed-in admin reads it (the founder, 16 December 2026): the server marks
// the request (`server/middleware/20.draft-preview.ts`), and `useDraftPreview` carries that in
// `useState`. Here the state is set directly, as the server would.

let wrappers: { unmount: () => void }[] = []
afterEach(() => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers = []
  for (const page of [aboutPage, accessibilityPage, dataPage, privacyPage, promisePage])
    clearNuxtState(`draft-preview:${page.path}`)
})

async function expectNoAxeViolations(element: Element) {
  const results = await axe.run(element, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    // Colour contrast needs real layout; the token contrast test covers the notice's colours.
    rules: { 'color-contrast': { enabled: false } },
  })
  expect(results.violations.map((v) => ({ rule: v.id, targets: v.nodes.length }))).toEqual([])
}

describe('useDraftPreview', () => {
  it('is not a preview on a published page', () => {
    expect(useDraftPreview(true, '/sample-published')).toBe(false)
  })

  it('is a 404 on a draft page the server did not mark', () => {
    expect(() => useDraftPreview(false, '/sample-draft')).toThrow(
      expect.objectContaining({ statusCode: 404 }),
    )
  })

  it('is a preview on a draft page the server marked, unless its copy is not written', () => {
    useState<boolean>('draft-preview:/sample-draft').value = true
    expect(useDraftPreview(false, '/sample-draft')).toBe(true)
    expect(() => useDraftPreview(false, '/sample-draft', { written: false })).toThrow(
      expect.objectContaining({ statusCode: 404 }),
    )
    clearNuxtState('draft-preview:/sample-draft')
  })
})

describe('draft pages as an admin reads them', () => {
  const pages = [
    { name: 'about', page: aboutPage, component: AboutPage },
    { name: 'accessibility statement', page: accessibilityPage, component: AccessibilityPage },
    { name: 'how we handle data', page: dataPage, component: DataPage },
    { name: 'privacy notice', page: privacyPage, component: PrivacyPage },
  ]

  for (const { name, page, component } of pages) {
    it(`shows the ${name} with the draft notice, with no axe failures`, async () => {
      expect(page.published).toBe(false)
      useState<boolean>(`draft-preview:${page.path}`).value = true
      const wrapper = await mountSuspended(component, { attachTo: document.body })
      wrappers.push(wrapper)
      expect(wrapper.text()).toContain('Draft, not public')
      expect(wrapper.find('h1').text()).not.toBe('')
      await expectNoAxeViolations(wrapper.element)
    })
  }

  it('keeps the all-ages promise a 404 while its copy is not written', async () => {
    expect(promisePage.published).toBe(false)
    useState<boolean>(`draft-preview:${promisePage.path}`).value = true
    await expect(mountSuspended(PromisePage)).rejects.toMatchObject({ statusCode: 404 })
  })
})
