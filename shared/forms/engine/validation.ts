// Checking one answer. The same rules run in the browser and on the server
// from the same definition, and the server's answer is the one that counts. An issue names its rule;
// the words shown are the author's own message where the rule has one, the platform's otherwise.
import { OTHER, PATTERNS } from './types'
import type { Address, Context, FileRef, Issue, Question, Rule, Value } from './types'
import { addDays, isDate, isDateTime, isEmpty, isTime } from './values'
import { safePattern } from './pattern-guard'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE = /^\+?[\d\s().-]{6,24}$/
function isUrl(s: string): boolean {
  try {
    return ['http:', 'https:'].includes(new URL(s).protocol)
  } catch {
    return false
  }
}

/** Whether a question has no answer. Ticking a consent is its only answer, so `false` is empty there. */
export function unanswered(q: Question, value: unknown): boolean {
  if (q.type === 'consent') return value !== true
  return isEmpty(value)
}

const wrong: Issue = { rule: 'type' }
/** The longest an "Other" answer's own words may be. */
export const OTHER_MAX = 500
/**
 * The longest a text answer may ever be, whatever its rules say: a question's own `maxLength`
 * may only lower this. It keeps a form with no limit from collecting, or storing, a very long
 * answer (FE-05). Counted before trimming, so spaces can't get round it.
 */
export const TEXT_MAX = { 'text.short': 200, 'text.long': 5000 } as const
/**
 * The longest any typed answer may be, whatever its rules say, in one place: text as `TEXT_MAX`,
 * an email address as the 254 characters a mail path may hold (RFC 5321), a web address at 2,048,
 * and each part of a postal address on its own (a postcode at 16, room for the longest real
 * one with spacing to spare). Counted before trimming, and before any pattern runs, so a very
 * long value never reaches a regular expression (#265).
 */
export const LENGTH_MAX = {
  ...TEXT_MAX,
  email: 254,
  url: 2048,
  address: { line1: 200, line2: 200, town: 200, county: 200, postcode: 16, country: 200 },
} as const satisfies Record<string, number | Record<keyof Address, number>>
/**
 * The most files one question may take, and the longest a file's name, id and type may be,
 * whatever its rules say: a question's own `maxFiles` may only lower the count.
 */
export const FILE_MAX = { files: 10, name: 255, id: 100, type: 100 } as const
/**
 * An answer over the ceiling, told as the lowest limit that applies, with the author's own words
 * for it: the question's own `maxLength` when it is lower, so the person is given the number they
 * must actually meet, not one they would then be told again to cut below.
 */
function lowestMaxLength(q: Question, ceiling: number): Rule | undefined {
  let lowest: Rule | undefined
  for (const r of q.validation ?? [])
    if (r.rule === 'maxLength' && typeof r.value === 'number' && r.value < ceiling)
      if (!lowest || r.value < (lowest.value as number)) lowest = r
  return lowest
}
/**
 * The most characters a text answer may have: the lowest of its own `maxLength` and the ceiling.
 * What the form tells people (#323) and what it checks come from this one rule.
 */
export function textLimit(q: Question): number | undefined {
  if (q.type !== 'text.short' && q.type !== 'text.long') return undefined
  const ceiling = TEXT_MAX[q.type]
  return (lowestMaxLength(q, ceiling)?.value as number | undefined) ?? ceiling
}
function overCeiling(q: Question, ceiling: number): Issue {
  const lowest = lowestMaxLength(q, ceiling)
  if (!lowest) return { rule: 'maxLength', params: { max: ceiling } }
  return {
    rule: 'maxLength',
    params: { max: lowest.value as number },
    ...(lowest.message ? { message: lowest.message } : {}),
  }
}

/** Whether the value is the right shape for its question, before any of the author's rules. */
function shape(q: Question, value: unknown, other: unknown): Issue | null {
  const options = new Set((q.options ?? []).map((o) => o.id))
  const oneOption = (v: unknown) =>
    typeof v === 'string' && (options.has(v) || (q.allowOther === true && v === OTHER))
  const many = (v: unknown, each: (x: unknown) => boolean) =>
    Array.isArray(v) && v.every(each) && new Set(v).size === v.length
  // The words of an "Other" answer: a string of reasonable length, and only when Other is chosen
  // (anything sent without it is dropped before this, in the evaluation's clean step).
  const needsOther = (chosen: boolean): Issue | null => {
    if (!chosen) return null
    if (isEmpty(other)) return { rule: 'other' }
    if (typeof other !== 'string') return wrong
    return other.length > OTHER_MAX ? { rule: 'maxLength', params: { max: OTHER_MAX } } : null
  }
  switch (q.type) {
    case 'text.short':
    case 'text.long':
      if (typeof value !== 'string') return wrong
      return value.length > TEXT_MAX[q.type] ? overCeiling(q, TEXT_MAX[q.type]) : null
    case 'email':
      if (typeof value !== 'string') return wrong
      if (value.length > LENGTH_MAX.email) return overCeiling(q, LENGTH_MAX.email)
      return EMAIL.test(value.trim()) ? null : wrong
    case 'phone':
      return typeof value === 'string' && PHONE.test(value.trim()) ? null : wrong
    case 'url':
      if (typeof value !== 'string') return wrong
      if (value.length > LENGTH_MAX.url) return overCeiling(q, LENGTH_MAX.url)
      return isUrl(value.trim()) ? null : wrong
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? null : wrong
    case 'money':
      return typeof value === 'number' && Number.isSafeInteger(value) ? null : wrong
    case 'date':
      return isDate(value) ? null : wrong
    case 'time':
      return isTime(value) ? null : wrong
    case 'datetime':
      return isDateTime(value) ? null : wrong
    case 'yesno':
      return typeof value === 'boolean' ? null : wrong
    case 'consent':
      return value === true ? null : wrong
    case 'rating':
    case 'scale': {
      const min = q.type === 'rating' ? 1 : (q.scale?.min ?? 0)
      const max = q.scale?.max ?? 5
      return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
        ? null
        : wrong
    }
    case 'choice.single':
      return oneOption(value) ? needsOther(value === OTHER) : { rule: 'option' }
    case 'choice.dropdown':
      if (!q.multiple) return oneOption(value) ? needsOther(value === OTHER) : { rule: 'option' }
      return many(value, oneOption)
        ? needsOther((value as string[]).includes(OTHER))
        : { rule: 'option' }
    case 'choice.multiple':
      return many(value, oneOption)
        ? needsOther((value as string[]).includes(OTHER))
        : { rule: 'option' }
    case 'choice.ranking':
      return many(value, (v) => typeof v === 'string' && options.has(v)) &&
        (value as string[]).length === options.size
        ? null
        : { rule: 'option' }
    case 'address': {
      const a = value as Address
      const filled = (v: unknown) => typeof v === 'string' && v.trim() !== ''
      if (
        !a ||
        typeof a !== 'object' ||
        Array.isArray(a) ||
        !filled(a.line1) ||
        !filled(a.town) ||
        !filled(a.postcode)
      )
        return wrong
      // Only the known parts, and only as strings: anything else would skip every ceiling below.
      for (const [part, v] of Object.entries(a)) {
        if (!Object.hasOwn(LENGTH_MAX.address, part)) return wrong
        if (v !== undefined && v !== null && typeof v !== 'string') return wrong
      }
      // Each part has its own ceiling; the first one over it is named, so the form can say which (#293).
      for (const [part, max] of Object.entries(LENGTH_MAX.address)) {
        const v = a[part as keyof Address]
        if (typeof v === 'string' && v.length > max)
          return { rule: 'maxLength', params: { max, part } }
      }
      return null
    }
    case 'file': {
      if (!Array.isArray(value)) return wrong
      const one = (f: unknown) => {
        const file = f as FileRef
        return (
          !!f &&
          typeof f === 'object' &&
          !Array.isArray(f) &&
          Object.keys(f).every((k) => ['id', 'name', 'size', 'type'].includes(k)) &&
          typeof file.id === 'string' &&
          file.id.length > 0 &&
          file.id.length <= FILE_MAX.id &&
          typeof file.name === 'string' &&
          file.name.length > 0 &&
          file.name.length <= FILE_MAX.name &&
          typeof file.type === 'string' &&
          file.type.length <= FILE_MAX.type &&
          Number.isSafeInteger(file.size) &&
          file.size >= 0
        )
      }
      if (!value.every(one)) return wrong
      if (new Set(value.map((f: FileRef) => f.id)).size !== value.length) return wrong
      return value.length > FILE_MAX.files
        ? { rule: 'maxFiles', params: { max: FILE_MAX.files } }
        : null
    }
  }
}

function broken(
  rule: Rule,
  q: Question,
  value: Value,
  context: Context,
): Record<string, string | number> | null {
  const n = typeof rule.value === 'number' ? rule.value : null
  const length =
    typeof value === 'string' ? value.trim().length : Array.isArray(value) ? value.length : null
  switch (rule.rule) {
    case 'minLength':
      return typeof value === 'string' && n !== null && length! < n
        ? { min: n, length: length! }
        : null
    case 'maxLength':
      return typeof value === 'string' && n !== null && length! > n
        ? { max: n, length: length! }
        : null
    case 'min':
      return typeof value === 'number' && n !== null && value < n ? { min: n } : null
    case 'max':
      return typeof value === 'number' && n !== null && value > n ? { max: n } : null
    case 'whole':
      return typeof value === 'number' && !Number.isInteger(value) ? {} : null
    case 'minDate':
    case 'maxDate': {
      if (typeof value !== 'string' || value.length < 10) return null
      const bound =
        typeof rule.value === 'string'
          ? rule.value
          : rule.value && typeof rule.value === 'object' && 'today' in rule.value
            ? addDays(context.today, rule.value.today)
            : null
      if (!bound) return null
      const day = value.slice(0, 10)
      return (rule.rule === 'minDate' ? day < bound.slice(0, 10) : day > bound.slice(0, 10))
        ? { date: bound.slice(0, 10) }
        : null
    }
    case 'minChosen':
      return Array.isArray(value) && n !== null && length! < n ? { min: n } : null
    case 'maxChosen':
      return Array.isArray(value) && n !== null && length! > n ? { max: n } : null
    case 'pattern': {
      const pattern =
        typeof rule.value === 'string' && Object.hasOwn(PATTERNS, rule.value)
          ? PATTERNS[rule.value as keyof typeof PATTERNS]
          : undefined
      return typeof value === 'string' && pattern && !pattern.test(value.trim())
        ? { pattern: rule.value as string }
        : null
    }
    case 'regex': {
      // Only on free text, and only after `shape` has held the answer to its type's ceiling, so
      // the guard's sums for that ceiling hold. A pattern the guard refuses is never run; publishing
      // refuses it first (`unsafe-pattern`).
      if (q.type !== 'text.short' && q.type !== 'text.long') return null
      if (typeof value !== 'string' || typeof rule.value !== 'string') return null
      const pattern = safePattern(rule.value, TEXT_MAX[q.type])
      return pattern && !pattern.test(value.trim()) ? {} : null
    }
    case 'fileTypes': {
      if (q.type !== 'file' || !Array.isArray(rule.value)) return null
      const allowed = rule.value.map((t) => t.toLowerCase())
      const fits = (f: FileRef) =>
        allowed.some((t) =>
          t.startsWith('.')
            ? f.name.toLowerCase().endsWith(t)
            : t.endsWith('/*')
              ? f.type.toLowerCase().startsWith(t.slice(0, -1))
              : f.type.toLowerCase() === t,
        )
      return (value as FileRef[]).every(fits) ? null : { types: allowed.join(', ') }
    }
    case 'maxFileSize':
      return q.type === 'file' && n !== null && (value as FileRef[]).some((f) => f.size > n)
        ? { max: n }
        : null
    case 'maxFiles':
      return q.type === 'file' && n !== null && length! > n ? { max: n } : null
  }
}

/** Everything wrong with one visible question's answer. `other` is the text of its "Other" answer. */
export function check(
  q: Question,
  value: Value,
  required: boolean,
  context: Context,
  other?: unknown,
): Issue[] {
  if (unanswered(q, value))
    return required
      ? [{ rule: 'required', ...(q.requiredMessage ? { message: q.requiredMessage } : {}) }]
      : []
  const misshapen = shape(q, value, other)
  if (misshapen) return [misshapen]
  const issues: Issue[] = []
  for (const rule of q.validation ?? []) {
    const params = broken(rule, q, value, context)
    if (params)
      issues.push({
        rule: rule.rule,
        ...(rule.message ? { message: rule.message } : {}),
        ...(Object.keys(params).length ? { params } : {}),
      })
  }
  return issues
}
