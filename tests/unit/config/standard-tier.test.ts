import { describe, expect, it } from 'vitest'
import wranglerConfig from '../../../wrangler.jsonc?raw'
import { parseJsonc } from '../helpers/jsonc'

// Forms seal every answer with DATA_KEY and index reply addresses with
// BLIND_INDEX_KEY (ADR-0015, #224). Without them the form routes answer 503,
// so a live deploy must fail rather than ship forms that cannot store anything.

const config = parseJsonc(wranglerConfig) as {
  env: Record<string, { secrets?: { required?: string[] } }>
}

describe('standard-tier keys in the Wrangler config', () => {
  it('make a live deploy fail without the data key and the blind index key', () => {
    expect(config.env.live?.secrets?.required).toEqual(
      expect.arrayContaining(['DATA_KEY', 'BLIND_INDEX_KEY']),
    )
  })

  it('never list a previous data key, which is only set during a rotation', () => {
    expect(config.env.live?.secrets?.required).not.toContain('DATA_KEY_PREVIOUS')
  })
})
