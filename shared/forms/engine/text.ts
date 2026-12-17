// The words of a form in more than one language. The definition is written in the source language
// (British English); each other language is a translation of its pieces of text, keyed by where
// each piece sits (a question's label, an option, an ending's message). Ids, logic and answers
// never change with the language, so a response answered in Welsh is checked, stored and read
// exactly as one answered in English.
import { SOURCE_LOCALE } from './types'
import type { Definition, Locale, Question, TranslatedLocale, Translation } from './types'

/** One piece of translatable text: where it sits, and its words in the source language. */
export interface TextEntry {
  key: string
  text: string
}

interface Slot {
  key: string
  get: () => string | undefined
  set: (value: string) => void
}

/** Every piece of text on a form, with a way to read and replace it. The order is the reading order. */
function slots(def: Definition): Slot[] {
  const out: Slot[] = []
  const at = <T extends object, K extends keyof T>(key: string, owner: T | undefined, field: K) => {
    if (owner === undefined) return
    out.push({
      key,
      get: () => owner[field] as string | undefined,
      set: (value) => {
        owner[field] = value as T[K]
      },
    })
  }
  const p = def.presentation
  at('form.title', p, 'title')
  at('form.introduction', p, 'introduction')
  at('form.submitLabel', p, 'submitLabel')
  at('form.confirmation', p, 'confirmation')
  const question = (q: Question) => {
    at(`item:${q.id}.heading`, q, 'heading')
    at(`item:${q.id}.label`, q, 'label')
    at(`item:${q.id}.help`, q, 'help')
    at(`item:${q.id}.link`, q.link, 'label')
    at(`item:${q.id}.required`, q, 'requiredMessage')
    for (const option of q.options ?? []) at(`item:${q.id}.option:${option.id}`, option, 'label')
    // By place, not by name: two rules of the same name each keep their own message (FE-09).
    // Safe only because publishing refuses an outdated, missing or unknown translation: after a
    // reorder the stored English no longer matches, so a stale message can't go live.
    q.validation?.forEach((rule, i) => at(`item:${q.id}.rule:${i}`, rule, 'message'))
    at(`item:${q.id}.scale.min`, q.scale, 'minLabel')
    at(`item:${q.id}.scale.max`, q.scale, 'maxLabel')
  }
  for (const page of def.pages) {
    at(`page:${page.id}.title`, page, 'title')
    at(`page:${page.id}.help`, page, 'help')
    for (const item of page.items) {
      if (item.kind === 'question') question(item)
      else if (item.kind === 'row') item.items.forEach(question)
      else if (item.kind === 'group') {
        at(`item:${item.id}.label`, item, 'label')
        at(`item:${item.id}.help`, item, 'help')
        item.items.forEach(question)
      } else if (item.kind === 'content') at(`item:${item.id}.text`, item, 'text')
      else {
        at(`item:${item.id}.label`, item, 'label')
        at(`item:${item.id}.help`, item, 'help')
      }
    }
  }
  for (const c of def.calculations ?? []) at(`calculation:${c.id}.label`, c, 'label')
  for (const e of def.endings ?? []) {
    at(`ending:${e.id}.title`, e, 'title')
    at(`ending:${e.id}.message`, e, 'message')
  }
  for (const s of def.workflow?.stages ?? []) {
    at(`stage:${s.key}.name`, s, 'name')
    at(`stage:${s.key}.status`, s, 'status')
  }
  for (const t of def.workflow?.transitions ?? []) at(`move:${t.key}.label`, t, 'label')
  return out
}

/** Every piece of text the form has in its source language, by key. Empty and missing pieces are left out. */
export function textEntries(def: Definition): TextEntry[] {
  return slots(def).flatMap((slot) => {
    const text = slot.get()
    return text === undefined || text === '' ? [] : [{ key: slot.key, text }]
  })
}

/**
 * The form as somebody reading it in `locale` sees it: each piece of text replaced by its
 * translation, and the source language's words wherever there is none. The result carries no
 * translations, so it is what the page is sent and what the engine runs.
 */
export function localise(def: Definition, locale: Locale): Definition {
  const copy = structuredClone(def)
  const translation = locale === SOURCE_LOCALE ? undefined : def.translations?.[locale]
  delete copy.translations
  if (!translation) return copy
  for (const slot of slots(copy)) {
    const entry = translation[slot.key]
    if (entry !== undefined && slot.get() !== undefined) slot.set(entry.text)
  }
  return copy
}

/** How far a translation is from being complete: missing pieces, pieces whose English has changed since, and keys that no longer exist. */
export function translationGaps(
  def: Definition,
  locale: TranslatedLocale,
): { missing: string[]; outdated: string[]; unknown: string[] } {
  const translation: Translation = def.translations?.[locale] ?? {}
  const entries = textEntries(def)
  const keys = new Set(entries.map((e) => e.key))
  return {
    missing: entries.filter((e) => !translation[e.key]?.text).map((e) => e.key),
    outdated: entries
      .filter((e) => translation[e.key] !== undefined && translation[e.key]!.source !== e.text)
      .map((e) => e.key),
    unknown: Object.keys(translation).filter((k) => !keys.has(k)),
  }
}

/** Records a translation of one piece, remembering the English it was made from so a later change shows. */
export function translate(
  def: Definition,
  locale: TranslatedLocale,
  key: string,
  text: string,
): Definition {
  const source = textEntries(def).find((e) => e.key === key)
  if (!source) return def
  const copy = structuredClone(def)
  copy.translations = {
    ...copy.translations,
    [locale]: { ...copy.translations?.[locale], [key]: { text, source: source.text } },
  }
  return copy
}
