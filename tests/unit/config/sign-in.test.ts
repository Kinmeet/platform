import { describe, expect, it } from 'vitest'
import wranglerConfig from '../../../wrangler.jsonc?raw'
import { parseJsonc } from '../helpers/jsonc'

// The admin guard fails closed when the sign-in settings are missing, so a
// deployed environment without them answers every admin request with 503
// (#174). Previews don't inherit production vars, so each level is checked
// on its own. Nothing here may be a secret: the client secret and
// AUTH_SECRET are Worker secrets.

interface Level {
  vars?: Record<string, string>
  secrets?: { required?: string[] }
  previews?: Level
}

const config = parseJsonc(wranglerConfig) as { env: Record<string, Level> }

const levels: [string, Level | undefined][] = Object.entries(config.env).flatMap(
  ([name, level]) => [
    [name, level],
    [`${name} Previews`, level.previews],
  ],
)

describe('sign-in settings for the admin guard', () => {
  it('cover the deployed environments we expect', () => {
    // The old staging Worker is retired (#199): live and its Previews only.
    expect(levels.map(([name]) => name)).toEqual(['live', 'live Previews'])
  })

  it.each(levels)('are set in %s', (_name, level) => {
    expect(level?.vars?.OIDC_ISSUER).toMatch(/^https:\/\/[a-z0-9.-]+$/)
    expect(level?.vars?.OIDC_ADDRESS_DOMAIN).toBe('kinmeet.org.uk')
    expect(typeof level?.vars?.OIDC_CLIENT_ID).toBe('string')
  })

  it('no longer read Cloudflare Access settings', () => {
    for (const [, level] of levels) {
      expect(level?.vars?.ACCESS_AUD).toBeUndefined()
      expect(level?.vars?.ACCESS_TEAM_DOMAIN).toBeUndefined()
    }
  })

  it('never put a secret in vars', () => {
    for (const [, level] of levels) {
      expect(level?.vars?.OIDC_CLIENT_SECRET).toBeUndefined()
      expect(level?.vars?.AUTH_SECRET).toBeUndefined()
    }
  })

  it('give live its own client, once set, apart from every Preview', () => {
    const ids = levels.map(([, level]) => level?.vars?.OIDC_CLIENT_ID).filter((id) => id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('make a live deploy fail without the sign-in secrets (#199)', () => {
    // The names authConfig reads in server/utils/auth/config.ts.
    expect(config.env.live?.secrets?.required).toEqual(
      expect.arrayContaining(['AUTH_SECRET', 'OIDC_CLIENT_SECRET']),
    )
  })
})
