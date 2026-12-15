// Words for the builder's logic (ADR-0011): a condition read back as a sentence, and the values
// a route's target is chosen by. The sentence matches the stored condition exactly.
import type { Condition, Definition, Operand, Question, Route } from '#shared/forms/engine'
import { questionsOf } from '#shared/forms/engine'

type Translate = (key: string, params?: Record<string, string | number>) => string

export const formsQuestionName = (q: Pick<Question, 'label'> | undefined, t: Translate) =>
  q?.label.trim() || t('forms.fill.untitled')

export const formsTargetOf = (route: Route): string =>
  'page' in route.to ? `page:${route.to.page}` : `ending:${route.to.ending}`
export const formsRouteTarget = (value: string): Route['to'] =>
  value.startsWith('page:')
    ? { page: value.slice('page:'.length) }
    : { ending: value.slice('ending:'.length) }

export function formsConditionSentence(
  condition: Condition,
  def: Definition,
  t: Translate,
): string {
  const questions = new Map(questionsOf(def).map((q) => [q.question.id, q.question]))
  const calculations = new Map((def.calculations ?? []).map((c) => [c.id, c.label ?? c.key]))
  // An option with no wording yet is named by its place, never by its id.
  const optionName = (about: Question | undefined, id: string): string => {
    const at = about?.options?.findIndex((x) => x.id === id) ?? -1
    return (
      about?.options?.[at]?.label.trim() ||
      (at >= 0 ? t('forms.builder.details.option_n', { n: at + 1 }) : id)
    )
  }
  const operand = (o: Operand, about?: Question): string => {
    if ('answer' in o) return formsQuestionName(questions.get(o.answer), t)
    if ('calculation' in o) return calculations.get(o.calculation) ?? o.calculation
    if ('fact' in o) return o.fact
    if ('attribute' in o) return o.attribute
    if ('today' in o) return t('forms.builder.logic.today')
    if ('marking' in o) return o.marking
    if ('option' in o)
      return o.option === 'other' ? t('forms.fill.other_option') : optionName(about, o.option)
    if (typeof o.value === 'boolean') return t(o.value ? 'forms.fill.yes' : 'forms.fill.no')
    return String(o.value)
  }
  const say = (c: Condition, top: boolean): string => {
    for (const mode of ['all', 'any', 'none'] as const) {
      if (mode in c) {
        const parts = (c as Record<string, Condition[]>)[mode]!.map((x) => say(x, false))
        if (!parts.length) return t('forms.builder.logic.empty')
        const joined = parts.join(
          ` ${t(`forms.builder.logic.join_${mode === 'any' ? 'any' : 'all'}`)} `,
        )
        const text = mode === 'none' ? t('forms.builder.logic.none_of', { what: joined }) : joined
        return top || parts.length < 2 ? text : `(${text})`
      }
    }
    const leaf = c as Exclude<Condition, { all: unknown } | { any: unknown } | { none: unknown }>
    const about = 'answer' in leaf.left ? questions.get(leaf.left.answer) : undefined
    const right = Array.isArray(leaf.right)
      ? leaf.right
          .map((o) => operand(o, about))
          .join(leaf.op === 'between' ? ` ${t('forms.builder.logic.and')} ` : ', ')
      : leaf.right
        ? operand(leaf.right, about)
        : ''
    const days =
      leaf.op === 'within-days' ? t('forms.builder.logic.days_of', { days: leaf.days ?? 0 }) : ''
    return [operand(leaf.left), t(`forms.builder.operators.${leaf.op}`), days, right]
      .filter(Boolean)
      .join(' ')
  }
  return say(condition, true)
}
