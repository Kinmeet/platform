import { describe, expect, it } from 'vitest'
import { copyProblemsIn } from '../../../scripts/copy-check'

// check:copy over translations, form seeds and Markdown docs (plan 17.2, INF-06).

describe('the copy check', () => {
  it('finds banned terms and US spellings, with their line', () => {
    expect(copyProblemsIn('{\n  "a": "Join your chapter",\n  "b": "Pick a color"\n}')).toEqual([
      { line: 2, message: '"chapter" is not used at Kinmeet, use "local group" or "group"' },
      { line: 3, message: '"color" is a US spelling, use colour' },
    ])
  })

  it('passes British English with the right terms', () => {
    expect(copyProblemsIn('Find a meet near you. Each local group picks its own colour.')).toEqual(
      [],
    )
  })

  it('reads text as the stored-form checks do, so styled letters still match', () => {
    expect(copyProblemsIn('Ｍoot')).toHaveLength(1)
    expect(copyProblemsIn('mo​ot')).toHaveLength(1)
  })

  it('reads Markdown prose but not code, link targets or the rule itself', () => {
    const markdown = [
      'Terminology: "meet" (never moot), "group" (never chapter).',
      'Set `color` in CSS, see [the guide](https://example.org/center).',
      '```css',
      'a { color: red; }',
      '```',
      'Our chapter meets on Sunday.',
    ].join('\n')
    expect(copyProblemsIn(markdown, true)).toEqual([
      { line: 6, message: '"chapter" is not used at Kinmeet, use "local group" or "group"' },
    ])
  })

  it('still reads other words in brackets that start with "never"', () => {
    expect(copyProblemsIn('Come along (never mind the chapter meetup).', true)).toEqual([
      { line: 1, message: '"chapter" is not used at Kinmeet, use "local group" or "group"' },
    ])
    expect(copyProblemsIn('"all-ages" (never SFW/NSFW), (never moots)', true)).toEqual([])
    expect(copyProblemsIn('"all-ages" (never SFW or NSFW)', true)).toEqual([])
    expect(copyProblemsIn('(never SFW or anything else)', true)).not.toEqual([])
  })

  it('reports a Markdown code block that is never closed, at the end of the file', () => {
    expect(copyProblemsIn('Intro.\n```ts\nconst a = 1\nOur chapter meets.', true)).toEqual([
      {
        line: 4,
        message:
          'a code block opened on line 2 is never closed, so the rest of the file was not checked',
      },
    ])
  })

  it('reads code and links in files that are not Markdown', () => {
    expect(copyProblemsIn('`color` (never moot)')).toHaveLength(2)
  })
})
