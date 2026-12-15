// Shared helpers tidied in #221: the keys of a form's translatable text, and one list of a
// definition's ids. Made-up forms only.
import { describe, expect, it } from 'vitest'
import { idsOf, localise, textEntries, translate } from '../../../shared/forms/engine'
import type { Definition } from '../../../shared/forms/engine'

const twoPatterns: Definition = {
  format: 1,
  pages: [
    {
      id: 'p',
      title: 'Page',
      items: [
        {
          kind: 'question',
          id: 'code',
          key: 'code',
          type: 'text.short',
          label: 'Sample code',
          dataClass: 'internal',
          validation: [
            { rule: 'pattern', value: 'postcode', message: 'Use the first pattern.' },
            { rule: 'pattern', value: 'phone', message: 'Use the second pattern.' },
          ],
        },
      ],
    },
  ],
}

describe('rule messages in translations (FE-09)', () => {
  it('gives two rules of the same name a key each, by place', () => {
    const rules = textEntries(twoPatterns).filter((e) => e.key.includes('.rule:'))
    expect(rules).toEqual([
      { key: 'item:code.rule:0', text: 'Use the first pattern.' },
      { key: 'item:code.rule:1', text: 'Use the second pattern.' },
    ])
  })

  it('translates each one on its own, leaving the other as it was', () => {
    const welsh = translate(twoPatterns, 'cy', 'item:code.rule:1', 'Neges sampl')
    const shown = localise(welsh, 'cy').pages[0]!.items[0]
    expect(shown?.kind === 'question' && shown.validation?.map((r) => r.message)).toEqual([
      'Use the first pattern.',
      'Neges sampl',
    ])
  })
})

describe('idsOf', () => {
  it('lists every id a definition uses, inside rows and groups too', () => {
    const def: Definition = {
      format: 1,
      pages: [
        {
          id: 'p1',
          title: 'One',
          items: [
            {
              kind: 'question',
              id: 'q1',
              key: 'q1',
              type: 'yesno',
              label: 'A',
              dataClass: 'internal',
            },
            {
              kind: 'row',
              id: 'r1',
              items: [
                {
                  kind: 'question',
                  id: 'q2',
                  key: 'q2',
                  type: 'yesno',
                  label: 'B',
                  dataClass: 'internal',
                },
                {
                  kind: 'question',
                  id: 'q4',
                  key: 'q4',
                  type: 'yesno',
                  label: 'D',
                  dataClass: 'internal',
                },
              ],
            },
          ],
        },
        {
          id: 'p2',
          title: 'Two',
          items: [
            {
              kind: 'group',
              id: 'g1',
              key: 'g1',
              label: 'Sample group',
              items: [
                {
                  kind: 'question',
                  id: 'q3',
                  key: 'q3',
                  type: 'yesno',
                  label: 'C',
                  dataClass: 'internal',
                },
              ],
            },
          ],
        },
      ],
      calculations: [{ id: 'c1', key: 'c1', type: 'number', expression: { value: 1 } }],
      endings: [{ id: 'e1', title: 'Done', message: 'Thank you.', submits: true }],
    }
    expect([...idsOf(def)].sort()).toEqual([
      'c1',
      'e1',
      'g1',
      'p1',
      'p2',
      'q1',
      'q2',
      'q3',
      'q4',
      'r1',
    ])
  })
})
