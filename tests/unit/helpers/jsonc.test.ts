import { describe, expect, it } from 'vitest'
import { parseJsonc } from './jsonc'

// The config tests read wrangler.jsonc with this helper (INF-14).

describe('parseJsonc', () => {
  it('reads comments and trailing commas', () => {
    expect(parseJsonc('{\n  // a note\n  "a": 1, /* more */\n  "b": [1, 2,],\n}')).toEqual({
      a: 1,
      b: [1, 2],
    })
  })

  it('leaves text inside strings alone', () => {
    expect(parseJsonc('{ "a": "x,}", "b": "// not a comment", "c": "/* nor this */" }')).toEqual({
      a: 'x,}',
      b: '// not a comment',
      c: '/* nor this */',
    })
  })

  it('throws on an unterminated block comment instead of hanging', () => {
    expect(() => parseJsonc('{ "a": 1 /* never closed')).toThrow()
  })

  it('throws on text that is not JSONC', () => {
    expect(() => parseJsonc('{ "a": }')).toThrow()
  })
})
