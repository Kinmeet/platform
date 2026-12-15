// The copy check's rules (firm rule 4), kept apart from the file walking in
// check-copy.ts so they can be tested: banned terms and common US spellings,
// read the way the stored-form checks read them (shared/forms/copy.ts).
import { bannedTerms } from '../shared/copy/banned-terms'
import { normaliseForChecks, US_SPELLINGS } from '../shared/forms/copy'

export interface CopyProblem {
  line: number
  message: string
}

// Text a Markdown line holds that is not prose: inline code, link targets,
// and the rule itself written exactly as "(never SFW/NSFW)", "(never SFW or NSFW)",
// "(never chapter)" or "(never moot)". Any other words in brackets are still read.
const NOT_PROSE = [
  /`[^`]*`/g,
  /\]\([^)]*\)/g,
  /\(never (?:n?sfw(?:(?:\/| or )n?sfw)?|chapters?|moots?)\)/gi,
]

const FENCE = /^\s*(```|~~~)/

/**
 * Problems in one file's text. `markdown` skips fenced code blocks and the
 * parts of a line in NOT_PROSE; other files are read line by line as they are.
 */
export function copyProblemsIn(text: string, markdown = false): CopyProblem[] {
  const problems: CopyProblem[] = []
  let fence: string | undefined
  let fenceLine = 0
  const lines = text.split('\n')
  lines.forEach((raw, index) => {
    let line = raw
    if (markdown) {
      const opens = raw.match(FENCE)?.[1]
      if (fence) {
        if (opens === fence) fence = undefined
        return
      }
      if (opens) {
        fence = opens
        fenceLine = index + 1
        return
      }
      for (const pattern of NOT_PROSE) line = line.replace(pattern, ' ')
    }
    line = normaliseForChecks(line)
    for (const { pattern, use } of bannedTerms) {
      const match = line.match(pattern)
      if (match)
        problems.push({
          line: index + 1,
          message: `"${match[0]}" is not used at Kinmeet, use ${use}`,
        })
    }
    for (const { pattern, use } of US_SPELLINGS) {
      const match = line.match(pattern)
      if (match)
        problems.push({ line: index + 1, message: `"${match[0]}" is a US spelling, use ${use}` })
    }
  })
  // An unclosed fence would otherwise hide the rest of the file from the check.
  if (fence)
    problems.push({
      line: lines.length,
      message: `a code block opened on line ${fenceLine} is never closed, so the rest of the file was not checked`,
    })
  return problems
}
