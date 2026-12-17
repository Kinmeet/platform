// The words for one answer on the "check and send" step (#310), as the application showed them
// before the engine: an option's label, not its id; yes and no as words; a ticked consent box as
// "Confirmed"; a skipped question as "Not answered". Always plain text, never markup. Made-up
// example: a single choice answered `other` with the words "Sample Group" reads "Sample Group".
import { OTHER, type Address, type Question, type Value } from '#shared/forms/engine'

type Translate = (key: string, params?: Record<string, unknown>, plural?: number) => string

/** An answer as the step shows it. `authors` is true where the words are the form author's. */
export interface AnswerWords {
  text: string
  /** The words are the author's (an option's label), so they carry the form's language. */
  authors: boolean
  /** Nothing was given. */
  empty: boolean
}

const ADDRESS_PARTS = ['line1', 'line2', 'town', 'county', 'postcode', 'country'] as const

/**
 * UK dates, such as 25 October 2026, read as calendar dates whatever the browser's time zone.
 * Always `en-GB`, not the site's locale: our copy rules want UK dates, and the engine stores a
 * plain calendar date, so it is read at midnight UTC and shown in UTC to keep the same day.
 */
export function ukDate(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`)
  if (Number.isNaN(parsed.getTime())) return date
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(parsed)
}

export function answerWords(t: Translate, q: Question, value: Value, other?: string): AnswerWords {
  const none = (): AnswerWords => ({
    text: t('forms.fill.review.not_answered'),
    authors: false,
    empty: true,
  })
  const ours = (text: string): AnswerWords => ({ text, authors: false, empty: false })
  const label = (id: string) => {
    if (id === OTHER) return other?.trim() || t('forms.fill.other_option')
    return q.options?.find((o) => o.id === id)?.label ?? id
  }
  // The words of "Other" are the person's, not the author's.
  const authored = (ids: string[]) => ids.some((id) => id !== OTHER)
  if (value === undefined || value === null || value === '') return none()
  if (Array.isArray(value) && value.length === 0) return none()
  switch (q.type) {
    case 'yesno':
      return typeof value === 'boolean'
        ? ours(t(value ? 'forms.fill.yes' : 'forms.fill.no'))
        : none()
    case 'consent':
      return value === true ? ours(t('forms.fill.review.confirmed')) : none()
    case 'choice.single':
    case 'choice.dropdown':
    case 'choice.multiple':
    case 'choice.ranking': {
      const ids = Array.isArray(value)
        ? value.filter((v): v is string => typeof v === 'string')
        : [String(value)]
      return {
        text: ids.map(label).join(q.type === 'choice.ranking' ? '\n' : ', '),
        authors: authored(ids),
        empty: false,
      }
    }
    // Whole pence, shown in pounds in the UK style (£1,234.50), whatever the browser's locale.
    case 'money':
      return typeof value === 'number'
        ? ours(
            new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(
              value / 100,
            ),
          )
        : none()
    case 'rating':
      return typeof value === 'number'
        ? ours(t('forms.fill.stars', { count: value }, value))
        : none()
    case 'date':
      return ours(ukDate(String(value)))
    case 'datetime': {
      const [date, time] = String(value).split('T')
      return ours(time ? `${ukDate(date!)}, ${time.slice(0, 5)}` : ukDate(date!))
    }
    // Files by the names the person gave them: their words, not the author's.
    case 'file': {
      if (!Array.isArray(value)) return none()
      const names = value.flatMap((f) => (typeof f === 'object' && f !== null ? [f.name] : []))
      return names.length ? ours(names.join('\n')) : none()
    }
    case 'address': {
      if (typeof value !== 'object') return none()
      const address = value as Address
      const lines = ADDRESS_PARTS.map((part) => address[part]?.trim()).filter(Boolean)
      return lines.length ? ours(lines.join('\n')) : none()
    }
    default:
      return ours(String(value))
  }
}
