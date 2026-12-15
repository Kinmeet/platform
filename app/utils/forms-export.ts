// A form's responses as a spreadsheet file (ADR-0011 phase 3d): one row per response, newest
// first, and one column per question across every version the responses were sent on. Each
// answer is read back against its own version, as on the response screen, and every cell is
// plain text. Cells that a spreadsheet would read as a formula are made text first.
import {
  RECEIVED,
  otherKey,
  stageOf,
  type Definition,
  type Entry,
  type Question,
} from '#shared/forms/engine'
import { formsAnswerText } from './forms-answers'
import { formsQuestionName } from './forms-logic'
import { visibleText } from './visible-text'

type Translate = (key: string, params?: Record<string, string | number>) => string

export interface FormsExport {
  slug: string
  complete: boolean
  versions: Record<string, { number: number | null; definition: Definition }>
  responses: {
    id: string
    stage: string
    receivedAt: number
    versionId: string
    address: string | null
    answers: Record<string, unknown>
  }[]
}

interface Column {
  key: string
  /** The question, or the group it sits in and the question inside it. */
  at: { question: string } | { group: string; question: string }
  label: string
}

/** Every question of a definition, in the form's order, with a repeating group's questions inside it. */
function columnsOf(def: Definition, t: Translate): Column[] {
  const columns: Column[] = []
  const add = (q: Question) =>
    columns.push({ key: q.id, at: { question: q.id }, label: formsQuestionName(q, t) })
  for (const page of def.pages)
    for (const item of page.items) {
      if (item.kind === 'question') add(item)
      else if (item.kind === 'row') item.items.forEach(add)
      else if (item.kind === 'group')
        for (const q of item.items)
          columns.push({
            key: `${item.id}.${q.id}`,
            at: { group: item.id, question: q.id },
            label: t('forms.responses.export.group_column', {
              group: item.label || t('forms.fill.untitled'),
              question: formsQuestionName(q, t),
            }),
          })
    }
  return columns
}

function questionAt(def: Definition, at: Column['at']): Question | undefined {
  for (const page of def.pages)
    for (const item of page.items) {
      if ('group' in at) {
        if (item.kind === 'group' && item.id === at.group)
          return item.items.find((q) => q.id === at.question)
      } else if (item.kind === 'question' && item.id === at.question) return item
      else if (item.kind === 'row') {
        const found = item.items.find((q) => q.id === at.question)
        if (found) return found
      }
    }
  return undefined
}

/** A cell a spreadsheet can't run: quoted, and starting with an apostrophe where it would read a formula. */
export function csvCell(text: string): string {
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
  return `"${safe.replace(/"/g, '""')}"`
}

export function formsExportCsv(data: FormsExport, t: Translate, at: (s: number) => string) {
  // Columns from the newest version first, then any question only an older one asked.
  const versions = Object.values(data.versions).sort((a, b) => (b.number ?? 0) - (a.number ?? 0))
  const columns: Column[] = []
  const seen = new Set<string>()
  for (const v of versions)
    for (const c of columnsOf(v.definition, t))
      if (!seen.has(c.key)) {
        seen.add(c.key)
        columns.push(c)
      }

  const header = [
    t('forms.responses.export.columns.response'),
    t('forms.responses.export.columns.received'),
    t('forms.responses.export.columns.stage'),
    t('forms.responses.export.columns.version'),
    t('forms.responses.export.columns.address'),
    ...columns.map((c) => c.label),
  ]
  const rows = data.responses.map((r) => {
    const version = data.versions[r.versionId]
    const def = version?.definition
    const stage =
      (def && stageOf(def, r.stage)?.name) ||
      (r.stage === RECEIVED ? t('forms.responses.stage_received') : r.stage)
    const answers = columns.map((c) => {
      const q = def && questionAt(def, c.at)
      if (!q) return ''
      if ('group' in c.at) {
        const entries = (
          Array.isArray(r.answers[c.at.group]) ? r.answers[c.at.group] : []
        ) as Entry[]
        return entries
          .map((e) => formsAnswerText(q, e[q.id], e[otherKey(q.id)], t))
          .filter(Boolean)
          .join('; ')
      }
      return formsAnswerText(q, r.answers[q.id], r.answers[otherKey(q.id)], t)
    })
    return [
      r.id,
      at(r.receivedAt),
      stage,
      version?.number == null ? '' : String(version.number),
      r.address ?? '',
      ...answers,
    ].map((text) => visibleText(text))
  })
  return `${BOM}${[header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`
}

/** A byte order mark, so spreadsheet programs read the file as UTF-8. */
const BOM = String.fromCharCode(0xfeff)

/** The file's name: the form's slug and today's date in the UK. */
export function formsExportName(slug: string, now = new Date()): string {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(now)
  return `${slug}-responses-${day}.csv`
}
