import { questionsOf, type Definition } from './engine'

/**
 * Reading a say hello message's answers by their shape (the founder's choice of 16 December
 * 2026), for the list on the server and the conversation in the browser.
 */

/** How much of a message the list shows. The rest is read in the conversation. */
export const PREVIEW_MAX = 120

/**
 * The questions that say who wrote and what they wrote, found by their shape rather than their
 * ids, so a later version that renames a question still shows: the short text that asks for a
 * nickname (or else the first short text), and the first long text.
 */
export function helloFields(def: Definition): { name: string | null; message: string | null } {
  const questions = questionsOf(def)
    .filter(({ group }) => !group)
    .map(({ question }) => question)
  const short = questions.filter((q) => q.type === 'text.short')
  const name = short.find((q) => q.autocomplete === 'nickname') ?? short[0]
  const message = questions.find((q) => q.type === 'text.long')
  return { name: name?.id ?? null, message: message?.id ?? null }
}

/** The start of a message on one line, cut at a word where it can be. */
export function previewOf(text: unknown): string | null {
  if (typeof text !== 'string') return null
  const line = text.replace(/\s+/g, ' ').trim()
  if (line.length <= PREVIEW_MAX) return line
  const cut = line.slice(0, PREVIEW_MAX)
  const space = cut.lastIndexOf(' ')
  return `${(space > PREVIEW_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}
