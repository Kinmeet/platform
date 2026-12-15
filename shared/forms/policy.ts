import { rolePermissions } from '../auth/permissions'
import { findPurpose, type FieldType, type Purpose } from '../privacy/purposes'
import type { P4Role } from '../privacy/roles'
import { conditionsOf, questionsOf } from './engine/definition'
import { textEntries, translationGaps } from './engine/text'
import { TEXT_MAX } from './engine/validation'
import { DATA_CLASSES, SOURCE_LOCALE } from './engine/types'
import type {
  Condition,
  DataClass,
  Definition,
  Expression,
  Locale,
  Mover,
  Operand,
  QuestionType,
  TranslatedLocale,
} from './engine/types'
import { copyProblems, hasSensitiveTerm } from './copy'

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
  /**
   * The languages it is offered in; British English always, and left out means only that. A
   * language is offered only once every piece of text has a current translation.
   */
  locales?: readonly Locale[]
}

export interface PolicyProblem {
  level: 'error'
  code:
    | 'unknown-purpose'
    | 'question-type-not-allowed'
    | 'free-text-not-allowed'
    | 'special-category'
    | 'class-below-minimum'
    | 'feature-not-supported'
    | 'length-limit-too-long'
    | 'reader-not-allowed'
    | 'no-readers'
    | 'retention-too-long'
    | 'reviewer-not-reader'
    | 'reviewer-cannot-read'
    | 'reviewer-people'
    | 'audience-roles-missing'
    | 'copy'
    | 'translation-missing'
    | 'translation-outdated'
    | 'translation-unknown'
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

/**
 * The least sensitive data class each question type may carry (FE-02). The class decides how an
 * answer is stored, kept and read (plan 07.2), and plan 22 encrypts every answer above `public`,
 * so a type where people write their own words or give contact details must never be marked as
 * less than this. Short text is often a name, so at least `personal`; long text is people's own
 * words, so at least `free-text`. Both are above `public`, so both are encrypted. Anything that
 * treats people's own words specially, such as the safeguarding hand-over (`hasFreeText`), goes
 * by the question's type, never by its class, so short text is covered there too. A type not listed may be marked `public`. The words typed into
 * an "Other" box are stored as `free-text` whatever the question's class (`server/forms/responses.ts`).
 */
const MINIMUM_CLASS: Partial<Record<QuestionType, DataClass>> = {
  'text.short': 'personal',
  'text.long': 'free-text',
  email: 'personal',
  phone: 'personal',
  url: 'personal',
  address: 'personal',
  file: 'personal',
  record: 'internal',
}

/** Where a class sits from least (`public`) to most (`special`) sensitive. */
export function classRank(cls: DataClass): number {
  return DATA_CLASSES.indexOf(cls)
}

/** The least sensitive class a question of this type may carry. */
export function minimumClass(type: QuestionType): DataClass {
  return MINIMUM_CLASS[type] ?? 'public'
}

/** The classes an author may choose for a question of this type: its minimum or more, never `special`. */
export function classesFor(type: QuestionType): DataClass[] {
  const floor = classRank(minimumClass(type))
  return DATA_CLASSES.filter((cls) => cls !== 'special' && classRank(cls) >= floor)
}

/**
 * Engine features the platform does not run (FE-01). The engine can describe them, but nothing on
 * the server marks answers, makes a move by itself or for the person who answered, runs an outcome
 * action or knows a fact or attribute, so a form that used one would show a stage or a move that
 * never happens. The policy refuses them until a purpose or module turns one on.
 */
export const UNSUPPORTED_FEATURES = [
  'marking',
  'automatic-move',
  'submitter-move',
  'outcome-action',
  'fact',
  'attribute',
] as const
export type UnsupportedFeature = (typeof UNSUPPORTED_FEATURES)[number]

/**
 * Whether the platform runs moves by this mover: only staff moves. A mover the engine gains later
 * fails to compile here until someone decides, so it can't slip through as allowed.
 */
function moverFeature(who: Mover): [] | [UnsupportedFeature] {
  switch (who) {
    case 'staff':
      return []
    case 'system':
      return ['automatic-move']
    case 'submitter':
      return ['submitter-move']
    default: {
      const unknown: never = who
      throw new Error(`unknown mover ${String(unknown)}`)
    }
  }
}

/** Where a definition uses a feature the platform does not run, by the id or key at fault. */
export function unsupportedFeatures(
  def: Definition,
): { at: string; feature: UnsupportedFeature }[] {
  const found: { at: string; feature: UnsupportedFeature }[] = []
  const seen = new Set<string>()
  const add = (at: string, feature: UnsupportedFeature) => {
    if (seen.has(`${at} ${feature}`)) return
    seen.add(`${at} ${feature}`)
    found.push({ at, feature })
  }
  const operand = (o: Operand, at: string) => {
    if ('fact' in o) add(at, 'fact')
    else if ('attribute' in o) add(at, 'attribute')
    else if ('marking' in o) add(at, 'marking')
  }
  const condition = (c: Condition, at: string): void => {
    if ('all' in c) c.all.forEach((x) => condition(x, at))
    else if ('any' in c) c.any.forEach((x) => condition(x, at))
    else if ('none' in c) c.none.forEach((x) => condition(x, at))
    else {
      operand(c.left, at)
      for (const right of Array.isArray(c.right) ? c.right : c.right ? [c.right] : [])
        operand(right, at)
    }
  }
  const expression = (e: Expression, at: string): void => {
    if (!('fn' in e)) operand(e, at)
    else if (e.fn === 'choose') {
      condition(e.when, at)
      expression(e.then, at)
      expression(e.else, at)
    } else if ('args' in e) e.args.forEach((a) => expression(a, at))
  }

  if (def.marking) add('form', 'marking')
  for (const { question } of questionsOf(def)) if (question.answer) add(question.id, 'marking')
  for (const { condition: c, owner } of conditionsOf(def)) condition(c, owner)
  for (const c of def.calculations ?? []) expression(c.expression, c.id)
  for (const move of def.workflow?.transitions ?? []) {
    for (const feature of moverFeature(move.who)) add(move.key, feature)
    if (move.actions?.length) add(move.key, 'outcome-action')
  }
  return found
}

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
    // The engine never takes a text answer longer than `TEXT_MAX`; a rule may only lower it.
    if (question.type === 'text.short' || question.type === 'text.long') {
      const cap = TEXT_MAX[question.type]
      if (
        (question.validation ?? []).some(
          (r) => r.rule === 'maxLength' && (typeof r.value !== 'number' || r.value > cap),
        )
      )
        add('length-limit-too-long', question.id, { most: String(cap) })
    }
    if (question.dataClass === 'special') add('special-category', question.id)
    else if (classRank(question.dataClass) < classRank(minimumClass(question.type)))
      add('class-below-minimum', question.id, { minimum: minimumClass(question.type) })
  }
  for (const { at, feature } of unsupportedFeatures(def))
    add('feature-not-supported', at, { feature })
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

  // A reviewer reads the responses, so may only be one of the form's readers, and a role that
  // may read responses at all. Kinmeet has no list of people to name, so reviewers are a role.
  for (const stage of def.workflow?.stages ?? []) {
    const review = stage.review
    if (!review) continue
    const role = review.reviewers.role
    if (role !== undefined && !(settings.readers as readonly string[]).includes(role))
      add('reviewer-not-reader', stage.key, { role })
    else if (
      role !== undefined &&
      !(rolePermissions[role as P4Role] ?? []).includes('submissions.read')
    )
      add('reviewer-cannot-read', stage.key, { role })
    if (review.reviewers.people?.length) add('reviewer-people', stage.key)
  }

  for (const { key, text } of textEntries(def)) {
    for (const code of copyProblems(text)) add('copy', key, { problem: code })
  }
  for (const locale of settings.locales ?? []) {
    if (locale === SOURCE_LOCALE) continue
    const gaps = translationGaps(def, locale)
    for (const key of gaps.missing) add('translation-missing', key, { locale })
    for (const key of gaps.outdated) add('translation-outdated', key, { locale })
    for (const key of gaps.unknown) add('translation-unknown', key, { locale })
  }
  // The words people read in another language follow the same rules, except English spelling.
  for (const [locale, translation] of Object.entries(def.translations ?? {})) {
    for (const [key, { text }] of Object.entries(translation ?? {})) {
      for (const code of copyProblems(text))
        if (code !== 'us_spelling') add('copy', key, { problem: code, locale })
    }
  }
  return problems
}

/**
 * What a question collects, for comparing two versions: its type, sensitivity, options, "Other",
 * whether more than one may be chosen, its scale and its rules with their values (FE-07). A rule's
 * own wording is left out: rewording is checked for sensitive terms instead.
 */
function shape(def: Definition): Map<string, string> {
  return new Map(
    questionsOf(def).map(({ question }) => [
      question.id,
      JSON.stringify([
        question.type,
        question.dataClass,
        (question.options ?? []).map((o) => o.id),
        question.allowOther ?? false,
        question.multiple ?? false,
        question.scale ? [question.scale.min ?? null, question.scale.max] : null,
        (question.validation ?? []).map((r) => [r.rule, r.value ?? null]),
      ]),
    ]),
  )
}

/**
 * Everything that decides who is asked what, who is stored and where a response goes: conditions,
 * routes and where they lead, groups and their limits, endings and whether they store, the email
 * question, calculations and the stages with their moves. Wording is checked for sensitive terms instead.
 */
function logicOf(def: Definition): string {
  return JSON.stringify({
    conditions: conditionsOf(def),
    routes: def.pages.map((p) => [p.id, p.routes ?? []]),
    items: def.pages.map((p) =>
      p.items
        .filter((i) => i.kind === 'group' || i.kind === 'respondent')
        .map((i) => (i.kind === 'group' ? [i.id, i.min ?? null, i.max ?? null] : [i.id])),
    ),
    endings: (def.endings ?? []).map((e) => [e.id, e.submits]),
    calculations: (def.calculations ?? []).map((c) => [c.id, c.type, c.expression, c.page ?? null]),
    stages: (def.workflow?.stages ?? []).map((s) => [s.key, s.kind, s.review ?? null]),
    moves: (def.workflow?.transitions ?? []).map(({ label: _label, ...move }) => move),
  })
}

/** Every piece of a form's text, in the source language and every translation. */
function allText(def: Definition): string[] {
  return [
    ...textEntries(def).map((e) => e.text),
    ...Object.values(def.translations ?? {}).flatMap((t) =>
      Object.values(t ?? {}).map((entry) => entry.text),
    ),
  ]
}

/**
 * Languages whose sensitive-term list no speaker has reviewed yet. The list in `publish.ts` is
 * English, so in these languages the check can't see a sensitive term: until a reviewed list
 * exists, any new or changed asking text in them, and turning one on, needs a second person.
 */
export const UNCHECKED_TERM_LOCALES: readonly Locale[] = ['cy']

/** The asking text (questions, their help and options) in the languages the term check can't read. */
function uncheckedAskingText(def: Definition): string {
  return JSON.stringify(
    UNCHECKED_TERM_LOCALES.map((locale) => [
      locale,
      Object.entries(def.translations?.[locale as TranslatedLocale] ?? {})
        .filter(([key]) => key.startsWith('item:'))
        .map(([key, { text }]) => [key, text])
        .sort(([a], [b]) => a!.localeCompare(b!)),
    ]),
  )
}

/** The data classes that make a form's content sensitive enough always to need a second person. */
const SENSITIVE_CLASSES: readonly DataClass[] = ['special']

/**
 * Whether publishing this version needs a second approver: someone else holding
 * `forms.approve_second`. A new form; a change of purpose, readers or audience; a question added
 * or changed in what it collects; a change of logic, including where a route leads, whether an
 * ending stores, the email question and the stages; a special-category question; or a sensitive
 * term (children, health, criminal records and the like) in any of its text, in any language.
 * Rewording or translating alone does not need one unless it brings in a sensitive term (the
 * founder's decision of 15 December 2026, replacing the ADR-0010 ruling on #160). The term list is
 * English, so until a speaker has reviewed one for Welsh, new or changed Welsh asking text and
 * turning a language on need a second person too.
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
  if (allText(next.definition).some((text) => hasSensitiveTerm({ 'en-GB': { text } }))) return true
  if (previous === null) return true
  const [a, b] = [previous.settings, next.settings]
  if (a.purpose !== b.purpose || a.audience !== b.audience) return true
  if ([...a.readers].sort().join() !== [...b.readers].sort().join()) return true
  if ([...(a.audienceRoles ?? [])].sort().join() !== [...(b.audienceRoles ?? [])].sort().join())
    return true
  const offered = new Set(a.locales ?? [])
  if ((b.locales ?? []).some((locale) => !offered.has(locale))) return true
  if (uncheckedAskingText(previous.definition) !== uncheckedAskingText(next.definition)) return true
  const before = shape(previous.definition)
  for (const [id, now] of shape(next.definition)) if (before.get(id) !== now) return true
  return logicOf(previous.definition) !== logicOf(next.definition)
}
