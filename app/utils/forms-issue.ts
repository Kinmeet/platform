// The words for an answer that needs another look, shared by a question and the error summary
// above the page (#308), so both say the same thing. Made-up example: an email question with
// the answer "not-an-address" is told what kind of answer is wanted.
import type { Issue, QuestionType } from '#shared/forms/engine'

/** An issue as the form shows it: the engine's, or `server` for one only the server found. */
export type ShownIssue = Omit<Issue, 'rule'> & { rule: Issue['rule'] | 'server' }

type Translate = (key: string, params?: Record<string, unknown>) => string

const TYPED: readonly string[] = [
  'email',
  'phone',
  'url',
  'number',
  'money',
  'date',
  'time',
  'datetime',
  'consent',
  'rating',
  'scale',
]

/** Whether the answer is of the wrong kind for a type that says which kind it wants. */
const wrongKind = (issue: ShownIssue, type?: QuestionType) =>
  issue.rule === 'type' && !!type && TYPED.includes(type)

/** The message for an issue on a question of `type` (none for a repeating group). */
export function issueMessage(t: Translate, issue: ShownIssue, type?: QuestionType): string {
  if (wrongKind(issue, type)) return t(`forms.issues.type_${type}`)
  return issue.message || t(`forms.issues.${issue.rule}`, issue.params ?? {})
}

/** Whether that message is the form author's own, and so in the form's language, not the site's. */
export function issueIsAuthors(issue: ShownIssue, type?: QuestionType): boolean {
  return !!issue.message && !wrongKind(issue, type)
}
