// The checks before publishing. The builder lists these as problems as the author works;
// an error blocks Publish and a warning does not. Each problem names the item it belongs to, so the
// list can link to it. Checks that need more than the definition (retention, who may answer, which
// modules are on) are added by the platform to the same list.
import { OTHER, PATTERNS } from './types'
import { certainty, unreached } from './reach'
import { respondentsOf } from './respondent'
import { isDecision, isFinal } from './workflow'
import type {
  Comparison,
  Condition,
  Definition,
  Expression,
  Operand,
  Question,
  Rule,
  RuleName,
} from './types'
import { calculationsRead } from './calculations'
import { patternFault } from './pattern-guard'
import { FILE_MAX, TEXT_MAX } from './validation'
import { conditionsOf, questionsOf } from './definition'
import type { Index, ValueKind } from './values'
import { indexOf, kindOfQuestion, operatorsFor } from './values'

export type ProblemCode =
  | 'no-label'
  | 'no-options'
  | 'no-scale'
  | 'unknown-reference'
  | 'later-reference'
  | 'outside-group'
  | 'unknown-option'
  | 'unknown-fact'
  | 'wrong-comparison'
  | 'incomplete-comparison'
  | 'unknown-target'
  | 'unknown-page'
  | 'route-back'
  | 'circular'
  | 'wrong-rule'
  | 'unsafe-pattern'
  | 'not-a-number'
  | 'never-reached'
  | 'never-shown'
  | 'required-never-shown'
  | 'shown-before-answered'
  | 'empty-condition'
  | 'no-questions'
  | 'stage-no-name'
  | 'stage-duplicate'
  | 'move-no-label'
  | 'move-duplicate'
  | 'move-unknown-stage'
  | 'move-nowhere'
  | 'returned-no-way-back'
  | 'stage-unreachable'
  | 'stage-dead-end'
  | 'review-wrong-kind'
  | 'review-no-reviewers'
  | 'review-no-criteria'
  | 'criterion-no-label'
  | 'review-quorum'
  | 'review-secret-marks'
  | 'reason-not-decision'
  | 'respondent-missing'
  | 'respondent-twice'
  | 'respondent-anonymous'
  | 'respondent-page-hidden'
  | 'respondent-skipped'
export interface Problem {
  level: 'error' | 'warning'
  code: ProblemCode
  at: string
  params?: Record<string, string>
}

export interface CheckOptions {
  /** Facts the platform resolves now. Left out, facts are not checked. */
  facts?: readonly string[]
  /** Attributes the platform resolves now. Left out, attributes are not checked. */
  attributes?: readonly string[]
  /** Whether a free regular expression may be used, once it passes the guard (`pattern-guard.ts`). */
  allowRegex?: boolean
  /** Whether the form records who answers, and so must ask a guest's address once. Left out, only the item's placing is checked. */
  respondent?: boolean
}

const CHOICES = ['choice.single', 'choice.multiple', 'choice.dropdown', 'choice.ranking']
export const RULES_FOR: Record<RuleName, string[]> = {
  minLength: ['text.short', 'text.long'],
  maxLength: ['text.short', 'text.long'],
  min: ['number', 'money', 'rating', 'scale'],
  max: ['number', 'money', 'rating', 'scale'],
  whole: ['number'],
  minDate: ['date', 'datetime'],
  maxDate: ['date', 'datetime'],
  minChosen: ['choice.multiple', 'choice.dropdown'],
  maxChosen: ['choice.multiple', 'choice.dropdown'],
  pattern: ['text.short'],
  // Only where people write their own words, whose answers the engine caps (`TEXT_MAX`).
  regex: ['text.short', 'text.long'],
  fileTypes: ['file'],
  maxFileSize: ['file'],
  maxFiles: ['file'],
}
/** A file type a `fileTypes` rule may name: an ending such as `.pdf`, or a media type such as `image/png` or `image/*`. */
const FILE_TYPE = /^(?:\.[a-z0-9]{1,10}|[a-z]+\/(?:\*|[a-z0-9][a-z0-9.+-]{0,60}))$/i

export function checkDefinition(def: Definition, options: CheckOptions = {}): Problem[] {
  const problems: Problem[] = []
  const index = indexOf(def)
  const error = (code: ProblemCode, at: string, params?: Record<string, string>) =>
    problems.push({ level: 'error', code, at, ...(params ? { params } : {}) })

  // ---- wording, options, rules ----
  def.pages.forEach((page) => {
    // A form of one page goes by the form's own title; pages need names once there are several.
    if (def.pages.length > 1 && !page.title.trim()) error('no-label', page.id)
    for (const it of page.items) {
      if (it.kind === 'group' && !it.label.trim()) error('no-label', it.id)
      if (it.kind === 'group' && !it.items.length) error('no-questions', it.id)
      if (it.kind === 'content' && !it.text.trim()) error('no-label', it.id)
    }
  })
  for (const { question: q } of questionsOf(def)) {
    if (!q.label.trim()) error('no-label', q.id)
    if (CHOICES.includes(q.type)) {
      if (!q.options?.length) error('no-options', q.id)
      for (const o of q.options ?? [])
        if (!o.label.trim()) error('no-label', q.id, { option: o.id })
    }
    if (q.type === 'scale' && (!q.scale || (q.scale.min ?? 0) >= q.scale.max))
      error('no-scale', q.id)
    for (const rule of q.validation ?? []) checkRule(rule, q)
  }
  function checkRule(rule: Rule, q: Question) {
    if (!RULES_FOR[rule.rule].includes(q.type))
      return error('wrong-rule', q.id, { rule: rule.rule })
    const v = rule.value
    const numeric = [
      'minLength',
      'maxLength',
      'min',
      'max',
      'minChosen',
      'maxChosen',
      'maxFileSize',
      'maxFiles',
    ].includes(rule.rule)
    if (numeric && typeof v !== 'number') error('wrong-rule', q.id, { rule: rule.rule })
    if (rule.rule === 'pattern' && !(typeof v === 'string' && Object.hasOwn(PATTERNS, v)))
      error('wrong-rule', q.id, { rule: rule.rule })
    if (
      rule.rule === 'fileTypes' &&
      !(Array.isArray(v) && v.length > 0 && v.every((t) => FILE_TYPE.test(t)))
    )
      error('wrong-rule', q.id, { rule: rule.rule })
    // A file count between one and the engine's own most; a size of at least one byte.
    if (
      rule.rule === 'maxFiles' &&
      typeof v === 'number' &&
      !(Number.isInteger(v) && v >= 1 && v <= FILE_MAX.files)
    )
      error('wrong-rule', q.id, { rule: rule.rule })
    if (rule.rule === 'maxFileSize' && typeof v === 'number' && !(Number.isInteger(v) && v >= 1))
      error('wrong-rule', q.id, { rule: rule.rule })
    if (rule.rule === 'regex') {
      if (!options.allowRegex || typeof v !== 'string')
        return error('wrong-rule', q.id, { rule: rule.rule })
      const fault = patternFault(v, TEXT_MAX[q.type as keyof typeof TEXT_MAX])
      if (fault) error('unsafe-pattern', q.id, { reason: fault })
    }
    if (
      (rule.rule === 'minDate' || rule.rule === 'maxDate') &&
      !(typeof v === 'string' || (v && typeof v === 'object' && 'today' in v))
    )
      error('wrong-rule', q.id, { rule: rule.rule })
  }

  // ---- conditions: what they refer to, and whether the comparison suits it ----
  const pageOfOwner = (owner: string): number | null =>
    index.questions.get(owner)?.page ??
    index.groups.get(owner)?.page ??
    index.pageOf.get(owner) ??
    null
  const contentPage = new Map<string, number>()
  def.pages.forEach((page, p) =>
    page.items.forEach((it) => it.kind === 'content' && contentPage.set(it.id, p)),
  )

  for (const { condition, owner } of conditionsOf(def)) {
    const ownerPage = pageOfOwner(owner) ?? contentPage.get(owner) ?? null // null: a calculation, which may read any page
    const ownerGroup = index.questions.get(owner)?.group?.id
    walk(condition, (c) => checkComparison(c, owner, ownerPage, ownerGroup))
    if (hollow(condition)) error('empty-condition', owner)
  }
  /** Whether a condition has a group with nothing in it, which says nothing an author can have meant. */
  function hollow(c: Condition): boolean {
    const parts = 'all' in c ? c.all : 'any' in c ? c.any : 'none' in c ? c.none : null
    return parts !== null && (!parts.length || parts.some(hollow))
  }
  function walk(c: Condition, each: (c: Comparison) => void): void {
    if ('all' in c) return c.all.forEach((x) => walk(x, each))
    if ('any' in c) return c.any.forEach((x) => walk(x, each))
    if ('none' in c) return c.none.forEach((x) => walk(x, each))
    each(c)
  }
  function kindOf(
    o: Operand,
    at: string,
    ownerPage: number | null,
    ownerGroup?: string,
  ): ValueKind | null {
    if ('answer' in o) {
      const q = index.questions.get(o.answer)
      const g = index.groups.get(o.answer)
      if (!q && !g) return (error('unknown-reference', at, { reference: o.answer }), null)
      if (ownerPage !== null && (q ?? g)!.page > ownerPage)
        return (error('later-reference', at, { reference: o.answer }), null)
      if (q?.group && q.group.id !== ownerGroup)
        return (error('outside-group', at, { reference: o.answer }), null)
      return q ? kindOfQuestion(q.question) : 'group'
    }
    if ('calculation' in o) {
      const c = index.calculations.get(o.calculation)
      if (!c) return (error('unknown-reference', at, { reference: o.calculation }), null)
      return c.type === 'date' ? 'date' : c.type === 'text' ? 'text' : 'number'
    }
    if ('fact' in o) {
      if (options.facts && !options.facts.includes(o.fact))
        return (error('unknown-fact', at, { reference: o.fact }), null)
      return 'any'
    }
    if ('attribute' in o) {
      if (options.attributes && !options.attributes.includes(o.attribute))
        return (error('unknown-fact', at, { reference: o.attribute }), null)
      return 'any'
    }
    if ('today' in o) return 'date'
    return 'any'
  }
  function checkComparison(
    c: Comparison,
    at: string,
    ownerPage: number | null,
    ownerGroup?: string,
  ) {
    const kind = kindOf(c.left, at, ownerPage, ownerGroup)
    const rights = c.right === undefined ? [] : Array.isArray(c.right) ? c.right : [c.right]
    for (const r of rights) kindOf(r, at, ownerPage, ownerGroup)
    if (kind === null) return
    if (kind !== 'any' && !operatorsFor(kind).includes(c.op))
      return error('wrong-comparison', at, { comparison: c.op })
    const needs = c.op === 'answered' || c.op === 'empty' ? 0 : c.op === 'between' ? 2 : 1
    if (rights.length < needs || (c.op === 'within-days' && c.days === undefined))
      return error('incomplete-comparison', at, { comparison: c.op })
    // An option named on the right must be one of the left question's own.
    if ('answer' in c.left) {
      const q = index.questions.get(c.left.answer)?.question
      const own = new Set([
        ...(q?.options ?? []).map((o) => o.id),
        ...(q?.allowOther ? [OTHER] : []),
      ])
      for (const r of rights)
        if ('option' in r && !own.has(r.option))
          error('unknown-option', at, { reference: c.left.answer, option: r.option })
    }
  }

  // ---- routes only go forward, to something that exists ----
  def.pages.forEach((page, p) => {
    for (const route of page.routes ?? []) {
      if ('ending' in route.to) {
        const id = route.to.ending
        if (!def.endings?.some((e) => e.id === id))
          error('unknown-target', page.id, { reference: id })
      } else {
        const target = index.pageOf.get(route.to.page)
        if (target === undefined) error('unknown-target', page.id, { reference: route.to.page })
        else if (target <= p) error('route-back', page.id, { reference: route.to.page })
      }
    }
  })

  // ---- calculations: what they read, where they are shown, and no circles ----
  const NUMERIC = new Set(['number', 'money', 'percent'])
  for (const c of def.calculations ?? []) {
    const shownOn = c.page === undefined ? null : index.pageOf.get(c.page)
    checkExpression(c.expression, c.id, index, NUMERIC.has(c.type), shownOn ?? null)
    if (c.page === undefined) continue
    if (shownOn === undefined) error('unknown-page', c.id, { reference: c.page })
    // Somebody answering reads it on its page, so it needs words of its own there.
    if (!c.label?.trim()) error('no-label', c.id)
  }
  /**
   * `numeric`: the value is used as a number, so an answer read here must be one. `shownOn`: the
   * page the calculation is shown on, where an answer from a later page has not been given yet.
   */
  function checkExpression(
    e: Expression,
    at: string,
    index: Index,
    numeric: boolean,
    shownOn: number | null,
  ): void {
    const later = (page: number, reference: string) => {
      if (shownOn !== null && page > shownOn)
        problems.push({
          level: 'warning',
          code: 'shown-before-answered',
          at,
          params: { reference },
        })
    }
    if (!('fn' in e)) {
      if ('answer' in e) {
        const q = index.questions.get(e.answer)
        if (!q) error('unknown-reference', at, { reference: e.answer })
        else if (q.group) error('outside-group', at, { reference: e.answer })
        else {
          if (numeric && kindOfQuestion(q.question) !== 'number')
            error('not-a-number', at, { reference: e.answer })
          later(q.page, e.answer)
        }
      } else if ('calculation' in e && !index.calculations.has(e.calculation))
        error('unknown-reference', at, { reference: e.calculation })
      return
    }
    if (e.fn === 'sum' || e.fn === 'count') {
      const g = index.groups.get(e.group)
      if (!g) return void error('unknown-reference', at, { reference: e.group })
      later(g.page, e.group)
      if (e.fn === 'sum') {
        const q = g.group.items.find((i) => i.id === e.of)
        if (!q) error('unknown-reference', at, { reference: e.of })
        else if (kindOfQuestion(q) !== 'number') error('not-a-number', at, { reference: e.of })
      }
      return
    }
    if (e.fn === 'choose') {
      checkExpression(e.then, at, index, numeric, shownOn)
      return checkExpression(e.else, at, index, numeric, shownOn)
    }
    // Arithmetic works on numbers; the other functions read dates and text as well.
    const arithmetic = ['add', 'subtract', 'multiply', 'divide', 'round'].includes(e.fn)
    e.args.forEach((a) => checkExpression(a, at, index, arithmetic, shownOn))
  }
  const reads = new Map((def.calculations ?? []).map((c) => [c.id, calculationsRead(c.expression)]))
  const state = new Map<string, 'open' | 'done'>()
  const circular = new Set<string>()
  const visit = (id: string, trail: string[]): void => {
    if (state.get(id) === 'done') return
    if (state.get(id) === 'open')
      return void trail.slice(trail.indexOf(id)).forEach((x) => circular.add(x))
    state.set(id, 'open')
    for (const next of reads.get(id) ?? []) if (reads.has(next)) visit(next, [...trail, id])
    state.set(id, 'done')
  }
  for (const id of reads.keys()) visit(id, [])
  for (const id of circular) error('circular', id)

  // ---- stages: each problem is at `stage:<key>` or `move:<key>` ----
  if (def.workflow?.stages.length) {
    const { stages, transitions } = def.workflow
    const seen = new Set<string>()
    for (const stage of stages) {
      if (seen.has(stage.key)) error('stage-duplicate', `stage:${stage.key}`)
      seen.add(stage.key)
      if (!stage.name.trim()) error('stage-no-name', `stage:${stage.key}`)
      const review = stage.review
      if (!review) continue
      const at = `stage:${stage.key}`
      if (stage.kind !== 'in_review') error('review-wrong-kind', at)
      const people = review.reviewers.people?.length ?? 0
      if (!review.reviewers.role && !people) error('review-no-reviewers', at)
      if (review.mode === 'scores') {
        // Only a vote can be secret: marks are shown with who gave them (Theo, #196).
        if (review.secret) error('review-secret-marks', at)
        if (!review.criteria?.length) error('review-no-criteria', at)
        else if (review.criteria.some((c) => !c.label.trim())) error('criterion-no-label', at)
      }
      // A named panel smaller than the least number who must vote could never reach it.
      else if (!review.reviewers.role && people < (review.quorum ?? 1)) error('review-quorum', at)
    }
    const moves = new Set<string>()
    for (const move of transitions) {
      const at = `move:${move.key}`
      if (moves.has(move.key)) error('move-duplicate', at)
      moves.add(move.key)
      if (!move.label.trim()) error('move-no-label', at)
      if (!seen.has(move.from) || !seen.has(move.to)) error('move-unknown-stage', at)
      else if (move.from === move.to) error('move-nowhere', at)
      else if (move.needsReason && !isDecision(def, move)) error('reason-not-decision', at)
    }
    // Somebody sent back must be able to send their changes in again, and only staff make moves,
    // so nothing can: a returned stage is refused until a way back exists (ADR-0011 amendment).
    for (const stage of stages)
      if (stage.kind === 'returned') error('returned-no-way-back', `stage:${stage.key}`)
    const reached = new Set([stages[0]!.key])
    for (let grew = true; grew;) {
      grew = false
      for (const t of transitions)
        if (reached.has(t.from) && seen.has(t.to) && !reached.has(t.to)) grew = !!reached.add(t.to)
    }
    for (const stage of stages) {
      const at = `stage:${stage.key}`
      if (!reached.has(stage.key))
        problems.push({ level: 'warning', code: 'stage-unreachable', at })
      else if (
        !isFinal(stage.kind) &&
        // A returned stage already has its own problem (`returned-no-way-back`), which says what
        // to do; one fault gets one message.
        stage.kind !== 'returned' &&
        !transitions.some((t) => t.from === stage.key)
      )
        problems.push({ level: 'warning', code: 'stage-dead-end', at })
    }
  }

  // ---- the respondent item: once, and nothing may hide it or route anybody past it ----
  const asked = respondentsOf(def)
  for (const extra of asked.slice(1)) error('respondent-twice', extra.item.id)
  // `settings`: the problem is the form's setting, which the builder opens.
  if (options.respondent === true && !asked.length) error('respondent-missing', 'settings')
  if (options.respondent === false) for (const r of asked) error('respondent-anonymous', r.item.id)
  const home = asked[0] ? def.pages[asked[0].page]! : null
  if (home?.visibleWhen) error('respondent-page-hidden', home.id)
  if (home) {
    def.pages.slice(0, asked[0]!.page).forEach((page) => {
      for (const route of page.routes ?? []) {
        if (certainty(route.when) === 'never') continue
        const to = route.to
        // Past its page, or to an ending that sends: either way the address is never asked.
        const past =
          'page' in to
            ? (index.pageOf.get(to.page) ?? -1) > asked[0]!.page
            : !!def.endings?.find((e) => e.id === to.ending)?.submits
        if (past) error('respondent-skipped', page.id, { reference: home.id })
      }
    })
  }

  // ---- what can never be reached or shown (warnings: they do not stop a publish) ----
  for (const u of unreached(def))
    problems.push({
      level: 'warning',
      code:
        u.why === 'route' ? 'never-reached' : u.required ? 'required-never-shown' : 'never-shown',
      at: u.at,
    })

  return problems
}

/** Whether a definition may be published: it has no error. Warnings do not block. */
export const publishable = (problems: Problem[]): boolean =>
  !problems.some((p) => p.level === 'error')
