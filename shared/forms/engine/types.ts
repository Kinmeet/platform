// The form definition and what the engine makes of it. A definition is data, never code: one JSON
// document per form version. Nothing in this folder imports
// from the platform, so the same files run in the browser and in the Worker.

/** The definition format this engine writes and reads. There is only one so far. */
export const FORMAT = 1

export const QUESTION_TYPES = [
  'text.short',
  'text.long',
  'email',
  'phone',
  'url',
  'number',
  'money',
  'date',
  'time',
  'datetime',
  'choice.single',
  'choice.multiple',
  'choice.dropdown',
  'choice.ranking',
  'yesno',
  'rating',
  'scale',
  'address',
  'file',
  'consent',
] as const
export type QuestionType = (typeof QUESTION_TYPES)[number]

/** The option id an "Other" answer uses. Its text is the answer held under `otherKey(questionId)`. */
export const OTHER = 'other'
export const otherKey = (questionId: string): string => `${questionId}:other`

export const DATA_CLASSES = ['public', 'internal', 'personal', 'free-text', 'special'] as const
export type DataClass = (typeof DATA_CLASSES)[number]

export interface Option {
  id: string
  label: string
}

export type Literal = string | number | boolean
/** One side of a comparison, or a leaf of a calculation. */
export type Operand =
  | { answer: string }
  | { calculation: string }
  | { fact: string }
  | { attribute: string }
  | { today: true }
  | { option: string }
  | { value: Literal }

export const OPERATORS = [
  'is',
  'is-not',
  'any-of',
  'contains',
  'not-contains',
  'starts-with',
  'more-than',
  'at-least',
  'less-than',
  'at-most',
  'between',
  'before',
  'after',
  'on-or-before',
  'on-or-after',
  'within-days',
  'includes',
  'not-includes',
  'includes-any',
  'includes-all',
  'count-at-least',
  'answered',
  'empty',
] as const
export type Operator = (typeof OPERATORS)[number]

export interface Comparison {
  left: Operand
  op: Operator
  /** One operand, or several for `any-of`, `between`, `includes-any` and `includes-all`. */
  right?: Operand | Operand[]
  /** For `within-days`: how many days either side of `right`. */
  days?: number
}
export type Condition =
  { all: Condition[] } | { any: Condition[] } | { none: Condition[] } | Comparison

export const RULES = [
  'minLength',
  'maxLength',
  'min',
  'max',
  'whole',
  'minDate',
  'maxDate',
  'minChosen',
  'maxChosen',
  'pattern',
  'regex',
  'fileTypes',
  'maxFileSize',
  'maxFiles',
] as const
export type RuleName = (typeof RULES)[number]
/**
 * Patterns an author may pick by name. A free `regex` is a separate rule, allowed only where the
 * platform's check options allow it and only once it passes the guard in `pattern-guard.ts` (FE-06).
 */
export const PATTERNS = {
  letters: /^[\p{L}\s'-]+$/u,
  digits: /^\d+$/,
  'letters-and-digits': /^[\p{L}\d]+$/u,
  'postcode-uk': /^[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}$/i,
} as const
export type PatternName = keyof typeof PATTERNS

export interface Rule {
  rule: RuleName
  /**
   * A number, a date, a pattern name, a regular expression (`regex`), a list of file types
   * (`fileTypes`), or `{ today: n }` for n days from today.
   */
  value?: string | number | string[] | { today: number }
  /** The author's own words when the rule fails. Without it the platform's default is shown. */
  message?: string
}

/**
 * What a `text.short` question may tell the browser it asks for, so it can offer to fill it in
 * (WCAG 1.3.5). Only these name purposes: the other types set their own (email, phone, address).
 */
export const NAME_AUTOCOMPLETE = ['name', 'given-name', 'family-name', 'nickname'] as const
export type NameAutocomplete = (typeof NAME_AUTOCOMPLETE)[number]

export interface Question {
  kind: 'question'
  id: string
  /** The readable name used in exports. Unique within a form. */
  key: string
  type: QuestionType
  /**
   * A short name for the question. When set, it is the question's heading (the fieldset legend)
   * and the label is the statement beside it, as for a consent box; the review page names the
   * answer by it.
   */
  heading?: string
  label: string
  help?: string
  /** `choice.*`: the options. Each id is unique within its question and never reused. */
  options?: Option[]
  /** `choice.single`, `choice.multiple`, `choice.dropdown`: also offer "Other" with a text answer. */
  allowOther?: boolean
  /** `choice.dropdown`: more than one may be chosen. */
  multiple?: boolean
  /** `rating`: the top of the scale (bottom is 1). `scale`: both ends, with optional labels. */
  scale?: { min?: number; max: number; minLabel?: string; maxLabel?: string }
  required?: boolean | Condition
  visibleWhen?: Condition
  validation?: Rule[]
  /** `text.short` only: what it asks for, from `NAME_AUTOCOMPLETE`. */
  autocomplete?: NameAutocomplete
  /**
   * A page the person may want to read before answering, such as the rules a consent question
   * refers to. Always `https:`; shown as a link that opens in a new tab, never as markup.
   */
  link?: { href: string; label: string }
  /** What to say when a required question is left unanswered, in place of the general message. */
  requiredMessage?: string
  dataClass: DataClass
}
/** A repeating group: the questions are answered once per entry. */
export interface Group {
  kind: 'group'
  id: string
  key: string
  label: string
  help?: string
  min?: number
  max?: number
  visibleWhen?: Condition
  items: Question[]
}
/** Two questions side by side at laptop width. */
export interface Row {
  kind: 'row'
  id: string
  items: [Question, Question]
}
export interface Content {
  kind: 'content'
  id: string
  text: string
  visibleWhen?: Condition
}
/**
 * The address of whoever answers, built in where the form records who answers: asked only of
 * somebody signed out, always required, and never hidden or skipped by the form's logic. Its answer
 * is the response's address, never one of its stored answers. The platform's own words stand in
 * for a label or help left out.
 */
export interface Respondent {
  kind: 'respondent'
  id: string
  label?: string
  help?: string
}
export type Item = Question | Group | Row | Content | Respondent

export type RouteTarget = { page: string } | { ending: string }
export interface Route {
  when: Condition
  to: RouteTarget
}
export interface Page {
  id: string
  title: string
  help?: string
  visibleWhen?: Condition
  items: Item[]
  /** In order; the first whose condition holds is taken. With none, the next page. */
  routes?: Route[]
}

export const FUNCTIONS = [
  'add',
  'subtract',
  'multiply',
  'divide',
  'round',
  'min',
  'max',
  'days-between',
  'add-days',
  'join',
] as const
export type FunctionName = (typeof FUNCTIONS)[number]
export type Expression =
  | Operand
  | { fn: FunctionName; args: Expression[]; places?: number }
  | { fn: 'sum'; group: string; of: string }
  | { fn: 'count'; group: string }
  | { fn: 'choose'; when: Condition; then: Expression; else: Expression }
/**
 * What a calculation's value is, and so how it reads: a number, money in whole minor units of the
 * network's currency (pence), a share shown as a percentage (0.25 reads as 25%), a date, or text.
 */
export const CALCULATION_TYPES = ['number', 'money', 'percent', 'date', 'text'] as const
export type CalculationType = (typeof CALCULATION_TYPES)[number]
export interface Calculation {
  id: string
  /** The readable name used in exports. Unique within a form, with the questions' keys. */
  key: string
  type: CalculationType
  expression: Expression
  /** What it is called where people read it: on its page, beside the answers, in the table. The key stands in without one. */
  label?: string
  /** The page it is shown on, as a read-only line after that page's questions. Without one, nobody answering sees it. */
  page?: string
}

/** A closing screen. One that does not submit stores nothing and shows its message. */
export interface Ending {
  id: string
  title: string
  message?: string
  submits: boolean
}

// ---- stages ----

export const STAGE_KINDS = [
  'pending',
  'in_review',
  'returned',
  'approved',
  'declined',
  'closed',
] as const
export type StageKind = (typeof STAGE_KINDS)[number]
/** Who may make a move: staff who may move this form's responses. Nobody else moves a response. */
export const MOVERS = ['staff'] as const
export type Mover = (typeof MOVERS)[number]
export interface Stage {
  key: string
  name: string
  kind: StageKind
  /** Asks for review of each response that arrives. Only on a stage of the kind in_review. */
  review?: Review
  /** What the person who sent the response is told its status is; the stage's name when left out. */
  status?: string
}
export interface Transition {
  key: string
  from: string
  to: string
  label: string
  who: Mover
  /** A move to an approved or declined stage is a decision; this one cannot be made without a reason for the record. */
  needsReason?: boolean
}

// ---- review: scores, or a vote ----
export const REVIEW_MODES = ['scores', 'vote'] as const
export type ReviewMode = (typeof REVIEW_MODES)[number]
export const PASS_MARKS = ['majority', 'two-thirds', 'unanimous'] as const
export type PassMark = (typeof PASS_MARKS)[number]
export const VOTES = ['for', 'against', 'abstain'] as const
export type Vote = (typeof VOTES)[number]
export interface Criterion {
  id: string
  label: string
  max: number
  weight?: number
}
/** Who reviews, and how, the responses that reach a stage. */
export interface Review {
  mode: ReviewMode
  /** The holders of a role, named people, or both. */
  reviewers: { role?: string; people?: string[] }
  /** Scores: what each reviewer marks, each from nought to its most. */
  criteria?: Criterion[]
  /** A vote: the share of the votes cast, for and against, that must be for. */
  pass?: PassMark
  /** A vote: the least number who must vote, abstentions included. */
  quorum?: number
  /** Reviewers see each other's reviews from the start. */
  open?: boolean
  /** A vote: nobody ever sees who voted which way, only the tally. */
  secret?: boolean
}
/** A form's stages. A response starts in the first. A form with none has one stage, Received, which is closed. */
export interface Workflow {
  stages: Stage[]
  transitions: Transition[]
}

/** The languages a form may be offered in. The first is the language its definition is written in. */
export const LOCALES = ['en-GB', 'cy'] as const
export type Locale = (typeof LOCALES)[number]
export const SOURCE_LOCALE = 'en-GB' satisfies Locale
export type TranslatedLocale = Exclude<Locale, typeof SOURCE_LOCALE>

/**
 * One language's words for a form, by where each piece sits (see `text.ts`). `source` is the
 * English the piece was translated from, so a later change to the English shows as outdated.
 */
export type Translation = Record<string, { text: string; source: string }>

export interface Definition {
  format: number
  pages: Page[]
  calculations?: Calculation[]
  endings?: Ending[]
  workflow?: Workflow
  presentation?: {
    /** The form's name, as its page's main heading. */
    title?: string
    introduction?: string
    submitLabel?: string
    confirmation?: string
    progress?: boolean
    /**
     * Show a "check your answers" step after the last page, where the person reads everything back
     * and sends from there (`nextStep` with `review`). A route to an ending that doesn't submit
     * skips it, as there is nothing to send.
     */
    review?: boolean
  }
  /** The form's words in each other language it is offered in. */
  translations?: Partial<Record<TranslatedLocale, Translation>>
}

// ---- answers and results ----

export interface Address {
  line1: string
  line2?: string
  town: string
  county?: string
  postcode: string
  country?: string
}
/** A file someone attached, as the browser describes it. The file itself is stored elsewhere. */
export interface FileRef {
  id: string
  name: string
  size: number
  type: string
}
export type Value = string | number | boolean | string[] | Address | FileRef[] | null | undefined
/** A repeating group's answer: one object per entry, keyed by question id. */
export type Entry = Record<string, Value>
/** Answers by question id; a group's by group id; an "Other" answer's text by `otherKey(id)`. */
export type Answers = Record<string, Value | Entry[]>

export interface Context {
  /** The operating day in UK time (Europe/London), `YYYY-MM-DD`. The engine never reads a clock. */
  today: string
  /**
   * Facts about the person answering, resolved by the server. The browser is sent them, never
   * asked. Left out, every fact is empty, so a comparison with one is false.
   */
  facts?: Record<string, Literal | null>
  /** Attributes of the record the form is attached to, resolved by the server. Left out, all are empty. */
  attributes?: Record<string, Literal | null>
  /** The person answering is signed out, so the form asks for their address (its respondent item). Left out, nobody is asked. */
  guest?: boolean
}

/** Why an answer is refused. `message` is the author's own wording where the rule carries one. */
export interface Issue {
  rule: RuleName | 'required' | 'type' | 'option' | 'other' | 'minEntries' | 'maxEntries'
  message?: string
  params?: Record<string, string | number>
}

export interface Evaluation {
  /** Every page, group, row, content and question by path. A question inside a group is `<group>.<entry>.<question>`. */
  visible: Record<string, boolean>
  required: Record<string, boolean>
  /** Only paths with something wrong. */
  issues: Record<string, Issue[]>
  calculated: Record<string, string | number | null>
  /** The pages the respondent passes through with these answers, in order. */
  route: string[]
  /** Where the route ends: an ending, or `null` for plain submission after the last page. */
  ending: Ending | null
  /** The answers with every hidden one removed. This, and nothing sent by the browser, is what is stored. */
  answers: Answers
  valid: boolean
}

export interface Limits {
  questions: number
  pages: number
  definitionBytes: number
  repeatEntries: number
  conditionDepth: number
}
export const DEFAULT_LIMITS: Limits = {
  questions: 200,
  pages: 30,
  definitionBytes: 256 * 1024,
  repeatEntries: 20,
  conditionDepth: 3,
}
