import { describe, expect, it } from 'vitest'
import messages from '../../../i18n/locales/en-GB.json'
import { purposes } from '../../../shared/privacy/purposes'
import { p4Roles } from '../../../shared/privacy/roles'

// How we handle data (#302) is built from the purposes registry, so every
// purpose, keeping rule and reader it can show needs its words. Adding a
// purpose, a retention base or a P4 role without them fails here.
const copy = messages.data_page as unknown as {
  keep: Record<string, string>
  readers: Record<string, string>
}
const why = messages.privacy.why as unknown as Record<string, Record<string, string>>

describe('how we handle data copy', () => {
  it.each(Object.keys(purposes))('names the %s purpose and says why', (id) => {
    expect(why[id]?.what?.trim()).toBeTruthy()
    expect(why[id]?.why?.trim()).toBeTruthy()
  })

  // Every P4 role a purpose could name, by role title only (firm rule 3).
  it.each(p4Roles)('has a role title for %s', (role) => {
    expect(copy.readers[role]?.trim()).toBeTruthy()
  })

  it('has a role title only for P4 roles', () => {
    expect(Object.keys(copy.readers).sort()).toEqual([...p4Roles].sort())
  })

  // The keeping time comes from the registry, never typed into the words.
  const rules = new Set(
    Object.values(purposes).flatMap((purpose) => {
      const retention: { base: string; backstop?: string } = purpose.retention
      return [retention.base, ...(retention.backstop ? [retention.backstop] : [])]
    }),
  )
  it.each([...rules])(
    'has words for the %s keeping rule, with the months left to the registry',
    (rule) => {
      const text = copy.keep[rule]
      expect(text).toContain('{months}')
      expect(text).not.toMatch(/\d/)
    },
  )
})
