// Fails if text uses words the handbook bans or common US spellings (rule 4).
// Plan 17.2 checks the translation files (all user-facing text), the seed
// text of the built-in forms, and the Markdown docs.
import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { copyProblemsIn } from './copy-check'

const root = join(import.meta.dirname, '..')

async function filesIn(dir: string, extension: string, recursive = false): Promise<string[]> {
  const names = await readdir(join(root, dir), { recursive })
  return names
    .filter((name) => name.endsWith(extension))
    .sort()
    .map((name) => join(root, dir, name))
}

const files = [
  ...(await filesIn('i18n/locales', '.json')),
  ...(await filesIn('shared/forms/seeds', '.ts')),
  ...(await filesIn('docs', '.md', true)),
]

const problems: string[] = []
for (const file of files) {
  const text = await readFile(file, 'utf8')
  for (const { line, message } of copyProblemsIn(text, file.endsWith('.md')))
    problems.push(`${relative(root, file)}:${line}: ${message}`)
}

if (problems.length > 0) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log(
  `Copy check passed: no banned terms or US spellings in ${files.length} files (translations, form seeds and docs).`,
)
