import { describe, expect, it } from 'vitest'
import { fixtureProblemsIn, fixtureProblemsInFile } from '../../../scripts/fixture-lint'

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
    expect(fixtureProblemsIn("ok@example.org\nto: 'test.organiser@kinmeet.org.uk'")).toEqual([
      { line: 2, address: 'test.organiser@kinmeet.org.uk' },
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

describe('the allowances in the repository', () => {
  const policyTest = 'tests/unit/forms-engine/policy.test.ts'
  const sendTest = 'tests/unit/server/email/send.test.ts'

  it('lets the policy tests use their four code@field paths and nothing else', () => {
    expect(
      fixtureProblemsInFile(
        policyTest,
        'unknown-purpose@settings.purpose no-readers@settings.readers ' +
          'too-long@settings.retentionMonths roles-missing@settings.audience',
      ),
    ).toEqual([])
    expect(fixtureProblemsInFile(policyTest, 'someone@settings.com')).toEqual([
      { line: 1, address: 'someone@settings.com' },
    ])
  })

  it("applies a file's allowance to that file only", () => {
    expect(fixtureProblemsInFile(sendTest, 'test.person@gmail.com')).toEqual([])
    expect(fixtureProblemsInFile('tests/unit/other.test.ts', 'test.person@gmail.com')).toEqual([
      { line: 1, address: 'test.person@gmail.com' },
    ])
  })
})
