// A short-text question may say which name it asks for, so the browser can offer to fill it in
// (WCAG 1.3.5, #222). Only the name purposes, and only on short text: the schema's `.refine`
// refuses the purpose on any other type. Made-up forms only.
import { describe, expect, it } from 'vitest'
import { NAME_AUTOCOMPLETE, parseDefinition } from '../../../shared/forms/engine'

const withQuestion = (question: Record<string, unknown>) => ({
  format: 1,
  pages: [
    {
      id: 'p',
      title: 'Page',
      items: [
        {
          kind: 'question',
          id: 'a',
          key: 'a',
          label: 'Sample',
          dataClass: 'personal',
          ...question,
        },
      ],
    },
  ],
})

describe('autocomplete on a question', () => {
  it.each(NAME_AUTOCOMPLETE)('takes "%s" on short text and keeps it', (purpose) => {
    const read = parseDefinition(withQuestion({ type: 'text.short', autocomplete: purpose }))
    expect(read.ok).toBe(true)
    const item = read.ok ? read.definition.pages[0]!.items[0] : undefined
    expect(item?.kind === 'question' && item.autocomplete).toBe(purpose)
  })

  it('refuses a purpose that is not on the list', () => {
    for (const purpose of ['email', 'street-address', 'cc-number', 'one-time-code', ''])
      expect(parseDefinition(withQuestion({ type: 'text.short', autocomplete: purpose })).ok).toBe(
        false,
      )
  })

  it('refuses it on any type but short text', () => {
    for (const type of ['text.long', 'email', 'yesno'])
      expect(parseDefinition(withQuestion({ type, autocomplete: 'name' })).ok).toBe(false)
  })

  it('leaves a question without one as it was', () => {
    const read = parseDefinition(withQuestion({ type: 'text.short' }))
    expect(read.ok).toBe(true)
    const item = read.ok ? read.definition.pages[0]!.items[0] : undefined
    expect(item?.kind === 'question' && 'autocomplete' in item).toBe(false)
  })
})
