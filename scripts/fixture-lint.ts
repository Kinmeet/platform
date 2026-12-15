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
