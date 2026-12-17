// The words for an answer that needs another look, shared by a question and the error summary
// above the page (#308), so both say the same thing. Made-up example: an email question with
// the answer "not-an-address" is told what kind of answer is wanted.
import {
  addDays,
  type Issue,
  type Question,
  type QuestionType,
  type Rule,
  textLimit,
} from '#shared/forms/engine'
import { ukDate } from './forms-answer'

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
  'address',
  'consent',
  'rating',
  'scale',
]
/** Questions answered by choosing, so an empty one is asked to choose, not to answer. */
const CHOSEN: readonly string[] = [
  'choice.single',
  'choice.multiple',
  'choice.dropdown',
  'yesno',
  'rating',
  'scale',
]

/** Whether the answer is of the wrong kind for a type that says which kind it wants. */
const wrongKind = (issue: ShownIssue, type?: QuestionType) =>
  issue.rule === 'type' && !!type && TYPED.includes(type)

/** The message for an issue on a question of `type` (none for a repeating group). */
export function issueMessage(t: Translate, issue: ShownIssue, type?: QuestionType): string {
  if (wrongKind(issue, type)) return t(`forms.issues.type_${type}`)
  if (issue.message) return issue.message
  if (issue.rule === 'required') {
    if (type === 'consent') return t('forms.issues.required_consent')
    return t(
      type && CHOSEN.includes(type) ? 'forms.issues.required_choice' : 'forms.issues.required',
    )
  }
  const params: Record<string, unknown> = { ...issue.params }
  // An address part over its ceiling says which part (#293), in one whole sentence per part.
  if (issue.rule === 'maxLength' && typeof params.part === 'string')
    return t(`forms.issues.maxLength_part.${params.part}`, { max: params.max })
  // Dates the UK way, as everywhere else on the site: 25 October 2026, not 2026-10-25.
  if (typeof params.date === 'string') params.date = ukDate(params.date)
  return t(`forms.issues.${issue.rule}`, params)
}

/** Whether that message is the form author's own, and so in the form's language, not the site's. */
export function issueIsAuthors(issue: ShownIssue, type?: QuestionType): boolean {
  return !!issue.message && !wrongKind(issue, type)
}

/** Rules whose words need nothing filled in. */
const PLAIN: readonly string[] = ['type', 'option', 'other', 'whole', 'pattern', 'regex']

/** The number or date a rule's words name, from the question's own rule; null when there is none. */
function paramsOf(rule: Rule, today: string): Record<string, string | number> | null {
  const { value } = rule
  switch (rule.rule) {
    case 'min':
    case 'minLength':
    case 'minChosen':
      return typeof value === 'number' ? { min: value } : null
    case 'max':
    case 'maxLength':
    case 'maxChosen':
      return typeof value === 'number' ? { max: value } : null
    case 'minDate':
    case 'maxDate':
      if (typeof value === 'string') return { date: value.slice(0, 10) }
      if (value && typeof value === 'object' && 'today' in value)
        return { date: addDays(today, value.today) }
      return null
    default:
      return null
  }
}

/**
 * An issue the server found, as the form shows it (#331). The server names only the rule, so
 * the words come from the question: its own message for that rule where it has one, and the
 * number or date the rule names. A rule we have no words or numbers for says `server`.
 */
export function serverIssue(
  raw: unknown,
  question: Question | undefined,
  today: string,
): ShownIssue {
  const rule = raw && typeof raw === 'object' ? (raw as { rule?: unknown }).rule : undefined
  if (typeof rule !== 'string' || !question) return { rule: 'server' }
  if (rule === 'required')
    return {
      rule,
      ...(question.requiredMessage ? { message: question.requiredMessage } : {}),
    }
  const own = question.validation?.find((r) => r.rule === rule)
  const message = own?.message ? { message: own.message } : {}
  if (PLAIN.includes(rule)) return { rule: rule as Issue['rule'], ...message }
  // A text answer over the engine's ceiling has no rule of its own, but its limit is known.
  const ceiling = rule === 'maxLength' && !own ? textLimit(question) : undefined
  const params = own ? paramsOf(own, today) : ceiling !== undefined ? { max: ceiling } : null
  if (!params) return { rule: 'server' }
  return { rule: rule as Issue['rule'], params, ...message }
}
