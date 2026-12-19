import { describe, expect, it } from 'vitest'
import { siteTitle } from '../../../../app/utils/page-title'

// The tab title (#11, A19): the page's title, then the site's name, but never the name twice.
const pattern = (page: string) => `${page} – Sample Site`

describe('siteTitle', () => {
  it("puts the site's name after the page's title", () => {
    expect(siteTitle('Roles we need', 'Sample Site', pattern)).toBe('Roles we need – Sample Site')
  })

  it('leaves the name off a title that already says it', () => {
    expect(siteTitle('Help us start Sample Site', 'Sample Site', pattern)).toBe(
      'Help us start Sample Site',
    )
    expect(siteTitle('About Sample Site', 'Sample Site', pattern)).toBe('About Sample Site')
  })

  it('is just the name when the page has no title', () => {
    expect(siteTitle(undefined, 'Sample Site', pattern)).toBe('Sample Site')
    expect(siteTitle('', 'Sample Site', pattern)).toBe('Sample Site')
  })

  it('matches the name as a whole word only', () => {
    expect(siteTitle('Sample Sites near you', 'Sample Site', pattern)).toBe(
      'Sample Sites near you – Sample Site',
    )
  })
})
