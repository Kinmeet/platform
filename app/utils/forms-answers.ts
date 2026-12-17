// A response's answers read back against the version of the form they were given on (ADR-0011):
// page by page, in the form's order, under the labels they were asked with. A question that was
// not answered shows nothing. Every value is plain text, never HTML.
import {
  OTHER,
  otherKey,
  type Address,
  type Definition,
  type Entry,
  type Question,
  type Value,
} from '#shared/forms/engine'
import { formsQuestionName } from './forms-logic'

type Translate = (key: string, params?: Record<string, string | number>) => string

export interface AnswerRow {
  key: string
  label: string
  text: string
  /** The repeating group entry it belongs to, for a heading before its first row. */
  entry: { name: string; n: number } | null
}
export interface AnswerPage {
  id: string
  title: string
  rows: AnswerRow[]
}

const isAddress = (v: unknown): v is Address =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && 'line1' in v

export function formsAnswerText(q: Question, value: unknown, other: unknown, t: Translate): string {
  if (value === null || value === undefined || value === '') return ''
  const optionLabel = (id: string) => {
    if (id === OTHER)
      return typeof other === 'string' && other ? other : t('forms.fill.other_option')
    const at = q.options?.findIndex((o) => o.id === id) ?? -1
    return (
      q.options?.[at]?.label || (at >= 0 ? t('forms.builder.details.option_n', { n: at + 1 }) : id)
    )
  }
  if (typeof value === 'boolean') return t(value ? 'forms.fill.yes' : 'forms.fill.no')
  if (typeof value === 'number') return String(value)
  if (typeof value === 'string') return q.options ? optionLabel(value) : value
  if (Array.isArray(value))
    return value
      .map((x) =>
        typeof x === 'string'
          ? q.options
            ? optionLabel(x)
            : x
          : String((x as { name?: unknown }).name ?? ''),
      )
      .join(', ')
  if (isAddress(value))
    return [value.line1, value.line2, value.town, value.county, value.postcode, value.country]
      .filter(Boolean)
      .join(', ')
  return ''
}

export function formsAnswerPages(
  def: Definition,
  answers: Record<string, unknown>,
  t: Translate,
): AnswerPage[] {
  const row = (
    q: Question,
    source: Record<string, unknown>,
    entry: AnswerRow['entry'],
    key: string,
  ) => {
    const text = formsAnswerText(q, source[q.id] as Value, source[otherKey(q.id)], t)
    return text ? [{ key, label: formsQuestionName(q, t), text, entry }] : []
  }
  return def.pages
    .map((page, i) => ({
      id: page.id,
      title: page.title || t('forms.fill.page_n', { n: i + 1 }),
      rows: page.items.flatMap((item): AnswerRow[] => {
        if (item.kind === 'question') return row(item, answers, null, item.id)
        if (item.kind === 'row') return item.items.flatMap((q) => row(q, answers, null, q.id))
        if (item.kind === 'group') {
          const entries = (Array.isArray(answers[item.id]) ? answers[item.id] : []) as Entry[]
          return entries.flatMap((e, n) =>
            item.items.flatMap((q) =>
              row(
                q,
                e,
                { name: item.label || t('forms.fill.entry', { n: n + 1 }), n: n + 1 },
                `${q.id}.${n}`,
              ),
            ),
          )
        }
        return []
      }),
    }))
    .filter((p) => p.rows.length > 0)
}
