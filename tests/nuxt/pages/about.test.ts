import { mountSuspended } from '@nuxt/test-utils/runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { aboutPage } from '../../../shared/pages/about'

// The About page (#304) is a 404 until it's published, so the end-to-end
// tests can't load it yet. This mounts it with the flag on, to check what the
// founder's review will see.
vi.mock('../../../shared/pages/about', async (original) => {
  const actual = await original<typeof import('../../../shared/pages/about')>()
  return { aboutPage: { ...actual.aboutPage, published: true } }
})

const { default: AboutPage } = await import('../../../app/pages/about.vue')

let wrappers: { unmount: () => void }[] = []
afterEach(() => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers = []
})

async function mount() {
  const wrapper = await mountSuspended(AboutPage)
  wrappers.push(wrapper)
  return wrapper
}

function copy(key: string): string {
  const text = useNuxtApp().$i18n.t(key)
  expect(text, `${key} is missing`).not.toBe(key)
  return text
}

describe('about page', () => {
  it('has one main heading and a heading for each section, in order', async () => {
    const wrapper = await mount()
    expect(wrapper.findAll('h1').map((h) => h.text())).toEqual([copy('about.title')])
    expect(wrapper.findAll('h2').map((h) => h.text())).toEqual(
      aboutPage.sections.map((section) => copy(`about.sections.${section.id}.heading`)),
    )
  })

  it('shows every paragraph of each section, in order', async () => {
    const wrapper = await mount()
    for (const section of aboutPage.sections) {
      const shown = wrapper
        .find(`h2#about-${section.id}`)
        .element.parentElement!.querySelectorAll('p')
      expect([...shown].map((p) => p.textContent?.trim())).toEqual(
        section.paragraphs.map((paragraph) => copy(`about.sections.${section.id}.${paragraph}`)),
      )
    }
  })

  it('names no regions, so landmarks stay few', async () => {
    const wrapper = await mount()
    expect(wrapper.findAll('section[aria-labelledby], section[aria-label]')).toHaveLength(0)
  })
})
