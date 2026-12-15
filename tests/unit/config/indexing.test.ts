import { describe, expect, it } from 'vitest'
import wranglerConfig from '../../../wrangler.jsonc?raw'
import nuxtConfig from '../../../nuxt.config.ts?raw'
import { LIVE_SITE_URL, NEVER_INDEXED, siteIndexable } from '../../../shared/indexing'
import { parseJsonc } from '../helpers/jsonc'

// D-14: index live's public pages only. Live and every Preview come from the
// same build, so the decision follows KINMEET_ENV at run time.

interface Level {
  vars?: Record<string, string>
  previews?: Level
}

const config = parseJsonc(wranglerConfig) as Level & { env: Record<string, Level> }

describe('search engine indexing', () => {
  it('is on for live only', () => {
    expect(siteIndexable('live')).toBe(true)
    for (const env of ['preview', 'staging', 'local', 'test', 'Live', '', undefined]) {
      expect(siteIndexable(env)).toBe(false)
    }
  })

  it('follows the KINMEET_ENV each deployed level sets', () => {
    const live = config.env.live!
    expect(siteIndexable(live.vars?.KINMEET_ENV)).toBe(true)
    expect(siteIndexable(live.previews?.vars?.KINMEET_ENV)).toBe(false)
    // Local development and the end-to-end Worker set none.
    expect(siteIndexable(config.vars?.KINMEET_ENV)).toBe(false)
  })

  it('never covers result pages, the admin, the helper, the API or sign-in', () => {
    expect([...NEVER_INDEXED]).toEqual(['/f/', '/admin', '/helper', '/api', '/sign-in'])
  })

  it('uses live’s address for absolute URLs', () => {
    expect(LIVE_SITE_URL).toBe('https://kinmeet.org.uk')
    expect(config.env.live!.vars?.SITE_ORIGIN).toBe(LIVE_SITE_URL)
  })

  it('is not switched on at build time', () => {
    // A build-time `indexable: true` would index every Preview too (ADR-0009).
    expect(nuxtConfig).not.toMatch(/indexable:\s*true/)
    expect(nuxtConfig).toMatch(/indexable:\s*false/)
  })
})
