import { describe, expect, it } from 'vitest'
import { forbiddenIn } from '../../../scripts/build-output-scan'

// The build output check (#141): no bot detection or fingerprinting code is bundled. A source
// map's encoded `mappings` can spell "BotD" by chance (#377) and must not fail the check.

describe('the build output scan', () => {
  it('finds the library named in code', () => {
    expect(forbiddenIn('chunk.mjs', 'import { load } from "@fingerprintjs/botd"')).toBe(
      'fingerprintjs',
    )
    expect(forbiddenIn('chunk.mjs', 'const BotD = 1')).toBe('BotD')
  })

  it("passes the option's own name", () => {
    expect(forbiddenIn('chunk.mjs', 'robots: { botDetection: false }')).toBeNull()
  })

  it("ignores a chance match in a source map's mappings", () => {
    const map = JSON.stringify({ version: 3, sources: ['app.vue'], names: [], mappings: ',BotD,' })
    expect(forbiddenIn('entry.mjs.map', map)).toBeNull()
  })

  it("still finds the library in a source map's sources or names", () => {
    const sources = JSON.stringify({
      version: 3,
      sources: ['node_modules/@fingerprintjs/botd/dist/botd.esm.js'],
      mappings: 'AAAA',
    })
    expect(forbiddenIn('entry.mjs.map', sources)).not.toBeNull()
    const names = JSON.stringify({ version: 3, sources: [], names: ['BotD'], mappings: 'AAAA' })
    expect(forbiddenIn('entry.mjs.map', names)).toBe('BotD')
  })

  it('checks a source map that is not JSON as a whole', () => {
    expect(forbiddenIn('broken.mjs.map', '{ "mappings": "botd"')).toBe('botd')
  })
})
