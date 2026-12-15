import { describe, expect, it } from 'vitest'
import messages from '../../../i18n/locales/en-GB.json'
import { aboutPage } from '../../../shared/pages/about'

// The About page (#304) shows one key per paragraph, in the order
// `aboutPage.sections` lists, so every key it names needs its words, and no
// words may sit unused where nobody reviews them.
type Section = Record<string, string>
const sections = messages.about.sections as unknown as Record<string, Section>

describe('about copy', () => {
  it('has words for the title and the lede', () => {
    for (const key of ['page_title', 'title', 'lede'] as const) {
      expect(messages.about[key].trim(), key).not.toBe('')
    }
  })

  it.each(aboutPage.sections.map((section) => [section.id, section] as const))(
    'has a heading and every paragraph for the %s section',
    (id, section) => {
      expect(sections[id]?.heading?.trim()).toBeTruthy()
      for (const paragraph of section.paragraphs) {
        expect(sections[id]?.[paragraph]?.trim(), `${id}.${paragraph}`).toBeTruthy()
      }
    },
  )

  it('has no words the page does not show', () => {
    const shown = aboutPage.sections.map((section) => [
      section.id,
      ['heading', ...section.paragraphs].sort(),
    ])
    expect(
      Object.entries(sections).map(([id, section]) => [id, Object.keys(section).sort()]),
    ).toEqual(shown)
  })

  // Firm rule 3: people appear by role title only. The words name no one, and
  // say that the website never gives a legal name.
  it('says the website names people by role and community name only', () => {
    expect(sections.open?.names).toContain('role and community name only')
  })
})
