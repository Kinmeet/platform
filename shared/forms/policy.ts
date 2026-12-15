import { findPurpose, type Purpose } from '../privacy/purposes'
import type { P4Role } from '../privacy/roles'
import type { FieldType } from './definition'
import { conditionsOf, questionsOf } from './engine/definition'
import type { DataClass, Definition, QuestionType } from './engine/types'
import { copyProblems, hasSensitiveTerm } from './publish'

/**
 * Kinmeet's rules over the forms engine (ADR-0011). The engine checks that a definition makes
 * sense; this checks that it is allowed. A form names one P3 purpose from the reviewed list in
 * `shared/privacy/purposes.ts`, and the purpose decides what may be asked, who may read it and for
 * how long it is kept. A form may only narrow the readers and shorten the retention.
 *
 * Nothing here reads a clock, a database or the request, so the builder shows these problems as
 * the author works and the server runs exactly the same code again on publish and on every read.
 */

/** Who may open a form. Only a form anyone can open is a public page with Turnstile on it. */
export const AUDIENCES = ['anyone', 'signed_in', 'role'] as const
export type Audience = (typeof AUDIENCES)[number]

/** What an admin sets on a form beside its definition. */
export interface FormSettings {
  purpose: string
  /** The P4 roles who may read its responses: the purpose's readers or fewer. */
  readers: readonly P4Role[]
  /** Shorter than the purpose's retention, or left out to use the purpose's. */
  retentionMonths?: number
  audience: Audience
  /** With `audience: 'role'`: the roles who may open it. */
  audienceRoles?: readonly P4Role[]
}

export interface PolicyProblem {
  level: 'error'
  code:
    | 'unknown-purpose'
    | 'question-type-not-allowed'
    | 'free-text-not-allowed'
    | 'special-category'
    | 'reader-not-allowed'
    | 'no-readers'
    | 'retention-too-long'
    | 'reviewer-not-reader'
    | 'audience-roles-missing'
    | 'copy'
  /** The id of the question, page or setting at fault, or `form` for the whole form. */
  at: string
  params?: Record<string, string>
}

/**
 * The engine's question types each P3 field type covers. A purpose lists field types in P3's own
 * words; a question is allowed when its engine type is covered by one of them. A type that no
 * field type covers (a file, a date, a record picker) can't be collected until a purpose allows it.
 */
const COVERS: Record<FieldType, readonly QuestionType[]> = {
  short_text: ['text.short'],
  long_text: ['text.long'],
  email: ['email'],
  call_name: ['text.short'],
  single_choice: ['choice.single', 'choice.dropdown', 'yesno'],
  confirm: ['consent'],
}

/** Question types where people write their own words. A form with any needs "pass to safeguarding" (SG6). */
const FREE_TEXT: readonly QuestionType[] = ['text.short', 'text.long']

export function allowedTypes(purpose: Purpose): Set<QuestionType> {
  return new Set(purpose.fieldTypes.flatMap((type) => COVERS[type]))
}

/** Whether people can write their own words anywhere on the form, so it needs the hand-over. */
export function hasFreeText(def: Definition): boolean {
  return questionsOf(def).some(
    ({ question }) => FREE_TEXT.includes(question.type) || question.allowOther === true,
  )
}

/** A public page, so the server verifies a Turnstile token on submission. Never on any other page. */
export function needsTurnstile(settings: Pick<FormSettings, 'audience'>): boolean {
  return settings.audience === 'anyone'
}

/** The months a response is kept from when its retention clock starts: the form's, never longer than the purpose's. */
export function retentionMonths(
  purpose: Purpose,
  settings: Pick<FormSettings, 'retentionMonths'>,
): number {
  return Math.min(settings.retentionMonths ?? purpose.retention.months, purpose.retention.months)
}

/** Every piece of admin-written text on a form, by where it is, for the copy checks. */
export function textsOf(def: Definition): { at: string; text: string }[] {
  const out: { at: string; text: string }[] = []
  const add = (at: string, text: string | undefined) => {
    if (text !== undefined && text !== '') out.push({ at, text })
  }
  for (const page of def.pages) {
    add(page.id, page.title)
    add(page.id, page.help)
    for (const item of page.items) {
      if (item.kind === 'content') add(item.id, item.text)
      else if (item.kind === 'group') {
        add(item.id, item.label)
        add(item.id, item.help)
      } else if (item.kind === 'respondent') {
        add(item.id, item.label)
        add(item.id, item.help)
      }
    }
  }
  for (const { question } of questionsOf(def)) {
    add(question.id, question.label)
    add(question.id, question.help)
    for (const option of question.options ?? []) add(question.id, option.label)
    for (const rule of question.validation ?? []) add(question.id, rule.message)
    add(question.id, question.scale?.minLabel)
    add(question.id, question.scale?.maxLabel)
  }
  for (const calculation of def.calculations ?? []) add(calculation.id, calculation.label)
  for (const ending of def.endings ?? []) {
    add(ending.id, ending.title)
    add(ending.id, ending.message)
  }
  for (const stage of def.workflow?.stages ?? []) {
    add(stage.key, stage.name)
    add(stage.key, stage.status)
  }
  for (const transition of def.workflow?.transitions ?? []) add(transition.key, transition.label)
  const p = def.presentation
  add('form', p?.introduction)
  add('form', p?.submitLabel)
  add('form', p?.confirmation)
  return out
}

/**
 * The problems that stop a form being published under Kinmeet's rules. Run beside the engine's
 * own `checkDefinition`, and again on every read of a stored version, so a row changed outside
 * publishing is never used.
 */
export function policyProblems(def: Definition, settings: FormSettings): PolicyProblem[] {
  const problems: PolicyProblem[] = []
  const add = (code: PolicyProblem['code'], at: string, params?: Record<string, string>) =>
    problems.push({ level: 'error', code, at, ...(params ? { params } : {}) })

  const purpose = findPurpose(settings.purpose)
  if (!purpose) {
    add('unknown-purpose', 'settings.purpose', { purpose: settings.purpose })
    return problems
  }

  const allowed = allowedTypes(purpose)
  for (const { question } of questionsOf(def)) {
    if (!allowed.has(question.type))
      add('question-type-not-allowed', question.id, { type: question.type })
    if (question.dataClass === 'special') add('special-category', question.id)
  }
  // The respondent item (the address of somebody signed out) is the "about you" contact every
  // purpose already includes, as in ADR-0010, so it is not one of the purpose's field types.
  if (hasFreeText(def) && !purpose.freeText) add('free-text-not-allowed', 'form')

  if (settings.readers.length === 0) add('no-readers', 'settings.readers')
  for (const reader of settings.readers) {
    if (!(purpose.readers as readonly string[]).includes(reader))
      add('reader-not-allowed', 'settings.readers', { role: reader })
  }
  if (settings.retentionMonths !== undefined && settings.retentionMonths > purpose.retention.months)
    add('retention-too-long', 'settings.retentionMonths', {
      most: String(purpose.retention.months),
    })
  if (settings.audience === 'role' && (settings.audienceRoles ?? []).length === 0)
    add('audience-roles-missing', 'settings.audience')

  // A reviewer reads the responses, so may only be one of the form's readers.
  for (const stage of def.workflow?.stages ?? []) {
    const role = stage.review?.reviewers.role
    if (role !== undefined && !(settings.readers as readonly string[]).includes(role))
      add('reviewer-not-reader', stage.key, { role })
  }

  for (const { at, text } of textsOf(def)) {
    for (const code of copyProblems(text)) add('copy', at, { problem: code })
  }
  return problems
}

/** What a question is, for comparing two versions: a changed label alone does not count. */
function shape(def: Definition): Map<string, string> {
  return new Map(
    questionsOf(def).map(({ question }) => [
      question.id,
      JSON.stringify([
        question.type,
        question.dataClass,
        (question.options ?? []).map((o) => o.id),
        question.allowOther ?? false,
      ]),
    ]),
  )
}

/** The data classes that make a form's content sensitive enough always to need a second person. */
const SENSITIVE_CLASSES: readonly DataClass[] = ['special']

/**
 * Whether publishing this version needs a second approver: someone else holding
 * `forms.approve_second`. A new form; a change of purpose, readers or audience; a question added
 * or changed in what it collects; a special-category question; or a sensitive term (children,
 * health, criminal records and the like) anywhere in its text. Wording changes alone do not.
 */
export function needsSecondApproval(
  previous: { definition: Definition; settings: FormSettings } | null,
  next: { definition: Definition; settings: FormSettings },
): boolean {
  if (
    questionsOf(next.definition).some(({ question }) =>
      SENSITIVE_CLASSES.includes(question.dataClass),
    )
  )
    return true
  if (textsOf(next.definition).some(({ text }) => hasSensitiveTerm({ 'en-GB': { text } })))
    return true
  if (previous === null) return true
  const [a, b] = [previous.settings, next.settings]
  if (a.purpose !== b.purpose || a.audience !== b.audience) return true
  if ([...a.readers].sort().join() !== [...b.readers].sort().join()) return true
  if ([...(a.audienceRoles ?? [])].sort().join() !== [...(b.audienceRoles ?? [])].sort().join())
    return true
  const before = shape(previous.definition)
  for (const [id, now] of shape(next.definition)) if (before.get(id) !== now) return true
  // A condition can change who is asked what, so a change of logic needs a second look too.
  return (
    JSON.stringify(conditionsOf(previous.definition)) !==
    JSON.stringify(conditionsOf(next.definition))
  )
}
