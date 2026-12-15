import { describe, expect, it } from 'vitest'
import { fixtureProblemsIn } from '../../../scripts/fixture-lint'

// The fixture lint (firm rule 2, plan 17.2, INF-06). Every address here is made up.

describe('the fixture lint', () => {
  it('accepts addresses at the domains reserved for examples and tests', () => {
    const text = [
      "const a = 'test.organiser@example.org'",
      "const b = 'Sample.Group+1@Example.COM'",
      "const c = 'someone@mail.example.net'",
      "const d = 'helper@kinmeet.test'",
      "const e = 'nobody@nowhere.invalid'",
    ].join('\n')
    expect(fixtureProblemsIn(text)).toEqual([])
  })

  it('refuses any other domain, with its line', () => {
    expect(fixtureProblemsIn("ok@example.org\nto: 'fern@kinmeet.org.uk'")).toEqual([
      { line: 2, address: 'fern@kinmeet.org.uk' },
    ])
  })

  it('refuses a domain that only looks reserved', () => {
    expect(fixtureProblemsIn('a@example.com.evil.org b@notexample.org c@test.org')).toEqual([
      { line: 1, address: 'a@example.com.evil.org' },
      { line: 1, address: 'b@notexample.org' },
      { line: 1, address: 'c@test.org' },
    ])
  })

  it('accepts a domain the file is allowed', () => {
    expect(fixtureProblemsIn('fern.fox@gmail.com', [/^gmail\.com$/])).toEqual([])
  })
})
