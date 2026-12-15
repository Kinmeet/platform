import { describe, expect, it } from 'vitest'
import messages from '../../../i18n/locales/en-GB.json'
import { privacyPage } from '../../../shared/pages/privacy'
import { purposes } from '../../../shared/privacy/purposes'

// The privacy notice (#144) is in P9's own words, with P9's gaps left out
// until the founder's M1 review closes them. It can't be published with any
// gap still open.
type Tree = { [key: string]: string | Tree }

function leaves(tree: Tree, prefix = ''): [string, string][] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'string' ? [[`${prefix}${key}`, value]] : leaves(value, `${prefix}${key}.`),
  )
}

const copy = messages.privacy as unknown as Tree & { draft?: Tree }

describe('privacy notice copy', () => {
  it.each(leaves(copy, 'privacy.'))('fills in %s', (_key, text) => {
    expect(text.trim()).not.toBe('')
  })

  // P9 marks its gaps in square brackets. None may reach the page.
  it.each(leaves(copy, 'privacy.'))('has no square-bracket gap in %s', (_key, text) => {
    expect(text).not.toMatch(/\[|\]/)
  })

  // The notice has a row for every purpose a form can collect for (plan 6.3, #214), so adding a
  // purpose to the registry without its words fails here, before any form can use it.
  it.each(Object.keys(purposes))('has the words for the %s purpose', (id) => {
    const sections = messages.privacy as unknown as Record<string, Record<string, unknown>>
    expect(sections.collect![`${id}_label`]).toEqual(expect.any(String))
    expect(sections.collect![id]).toEqual(expect.any(String))
    expect(sections.why![id]).toEqual({
      what: expect.any(String),
      why: expect.any(String),
      basis: expect.any(String),
    })
    // The keeping time comes from the registry, never typed into the words.
    expect(sections.keep![id]).toContain('{months}')
    expect(sections.keep![id]).not.toMatch(/\d/)
  })

  // Each gap is closed exactly when the page is published.
  it(`${privacyPage.published ? 'has' : 'waits for'} the date at the top`, () => {
    expect(privacyPage.lastUpdated !== null).toBe(privacyPage.published)
    expect(privacyPage.lastUpdated ?? '2000-01-01').toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it(`${privacyPage.published ? 'has' : 'waits for'} the role address`, () => {
    expect(privacyPage.address !== null).toBe(privacyPage.published)
    expect(privacyPage.address ?? 'role@example.org').toMatch(/^[^@\s]+@[^@\s]+\.[a-z]+$/)
  })

  it(`${privacyPage.published ? 'has no' : 'holds the'} proposed P9 edits in draft`, () => {
    const drafts = Object.keys(copy.draft ?? {})
    expect(drafts).toEqual(
      privacyPage.published
        ? []
        : [
            'scrambled_ip',
            'turnstile_what',
            'backups',
            'collect_trustee_application',
            'safety_what',
            'safety_why',
            'keep_say_hello',
            'keep_email_log',
            'keep_safety',
            'under_18_private',
          ],
    )
  })
})
