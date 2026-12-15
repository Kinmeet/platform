// The fixture lint's rule (firm rule 2, plan 17.2): an email address in test
// data or form seeds must be at a domain reserved for examples or testing
// (RFC 2606 and RFC 6761), so it can never reach a real inbox.

const ADDRESS = /[\w.%+-]+@[a-z\d-]+(?:\.[a-z\d-]+)+/gi

const RESERVED = /(?:^|\.)(?:example\.(?:com|org|net)|test|invalid)$/i

/** Addresses outside the reserved domains that a file may hold, and why. */
export interface Allowance {
  file: string
  domain: RegExp
  reason: string
}

export interface FixtureProblem {
  line: number
  address: string
}

/** Addresses in one file's text that are not at a reserved domain or allowed for the file. */
export function fixtureProblemsIn(text: string, allowed: readonly RegExp[] = []): FixtureProblem[] {
  const problems: FixtureProblem[] = []
  text.split('\n').forEach((line, index) => {
    for (const [address] of line.matchAll(ADDRESS)) {
      const domain = address.slice(address.lastIndexOf('@') + 1)
      if (RESERVED.test(domain) || allowed.some((pattern) => pattern.test(domain))) continue
      problems.push({ line: index + 1, address })
    }
  })
  return problems
}

// Each allowance names one file and says why it needs a real-world domain.
export const allowances: readonly Allowance[] = [
  {
    file: 'tests/unit/server/email/send.test.ts',
    domain: /^(?:gmail|googlemail)\.com$/i,
    reason: 'Tests the dot and +tag rules that apply only to Gmail addresses',
  },
  {
    file: 'tests/unit/server/email/queue.test.ts',
    domain: /^(?:gmail|googlemail)\.com$/i,
    reason: 'Tests that Gmail variants of one inbox count as one',
  },
  {
    file: 'tests/unit/scripts/fixture-lint.test.ts',
    domain:
      /^(?:kinmeet\.org\.uk|example\.com\.evil\.org|notexample\.org|test\.org|gmail\.com|settings\.(?:com|audience|purpose|readers|retentionMonths))$/,
    reason: "The lint's own tests: made-up addresses at domains it must refuse",
  },
  {
    file: 'tests/unit/forms-engine/policy.test.ts',
    domain: /^settings\.(?:audience|purpose|readers|retentionMonths)$/,
    reason: 'Policy problem codes are written code@field, such as unknown-purpose@settings.purpose',
  },
]

/** Problems in one repository file, with only that file's allowances applied. */
export function fixtureProblemsInFile(
  file: string,
  text: string,
  list: readonly Allowance[] = allowances,
): FixtureProblem[] {
  const allowed = list.filter((allowance) => allowance.file === file).map((a) => a.domain)
  return fixtureProblemsIn(text, allowed)
}
