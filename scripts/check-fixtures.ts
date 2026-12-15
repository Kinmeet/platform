// Fails if test data or a form seed holds an email address outside the
// domains reserved for examples (firm rule 2, plan 17.2). Addresses are
// reported by file and line only, so a real one doesn't reach the CI log.
import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { type Allowance, fixtureProblemsIn } from './fixture-lint'

const root = join(import.meta.dirname, '..')

// Each allowance names one file and says why it needs a real-world domain.
const allowances: Allowance[] = [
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
    domain: /^(?:kinmeet\.org\.uk|example\.com\.evil\.org|notexample\.org|test\.org|gmail\.com)$/,
    reason: "The lint's own tests: made-up addresses at domains it must refuse",
  },
  {
    file: 'tests/unit/forms-engine/policy.test.ts',
    domain: /^settings\.\w+$/,
    reason: 'Policy problem codes are written code@field, such as unknown-purpose@settings.purpose',
  },
]

const dirs = ['tests', 'shared/forms/seeds']
const problems: string[] = []
let checked = 0

for (const dir of dirs) {
  const entries = await readdir(join(root, dir), { recursive: true, withFileTypes: true })
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)))
    .sort()
  for (const file of files) {
    const text = await readFile(join(root, file), 'utf8')
    checked++
    const allowed = allowances.filter((a) => a.file === file).map((a) => a.domain)
    for (const { line } of fixtureProblemsIn(text, allowed))
      problems.push(
        `${file}:${line}: an email address outside example.com, .org, .net, .test or .invalid`,
      )
  }
}

if (problems.length > 0) {
  console.error(problems.join('\n'))
  console.error(
    'Use a made-up address such as test.organiser@example.org (.claude/rules/testing.md).',
  )
  process.exit(1)
}
console.log(
  `Fixture lint passed: every email address in ${checked} test and seed files is made up.`,
)
