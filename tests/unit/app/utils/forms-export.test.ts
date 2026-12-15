import { describe, expect, it } from 'vitest'
import type { Definition, Question } from '../../../../shared/forms/engine'
import {
  csvCell,
  formsExportCsv,
  formsExportName,
  type FormsExport,
} from '../../../../app/utils/forms-export'

// A form's responses as a spreadsheet file (ADR-0011 phase 3d). Made-up answers only.
const t = (key: string, params?: Record<string, string | number>) =>
  params ? `${key}${JSON.stringify(params)}` : key
const at = (s: number) => `at ${s}`

const q = (id: string, label: string, extra: Partial<Question> = {}): Question =>
  ({
    kind: 'question',
    id,
    key: id,
    type: 'text.short',
    label,
    dataClass: 'personal',
    ...extra,
  }) as Question

const v1: Definition = {
  format: 1,
  pages: [
    {
      id: 'p1',
      title: 'About you',
      items: [
        q('name', 'Your name'),
        q('colour', 'Favourite colour', {
          type: 'choice.single',
          options: [
            { id: 'g', label: 'Green' },
            { id: 'b', label: 'Blue' },
          ],
          dataClass: 'internal',
        }),
        q('old', 'A question only version 1 asked'),
      ],
    },
  ],
  workflow: {
    stages: [
      { key: 'received', name: 'New', kind: 'pending' },
      { key: 'done', name: 'Finished', kind: 'closed' },
    ],
    transitions: [{ key: 'finish', from: 'received', to: 'done', label: 'Finish', who: 'staff' }],
  },
}
const v2: Definition = {
  format: 1,
  pages: [
    {
      id: 'p1',
      title: 'About you',
      items: [
        q('name', 'What should we call you?'),
        q('colour', 'Favourite colour', {
          type: 'choice.single',
          options: [{ id: 'g', label: 'Green' }],
          dataClass: 'internal',
        }),
        {
          kind: 'group',
          id: 'pets',
          key: 'pets',
          label: 'Pets',
          items: [q('pet', 'Pet name')],
        },
      ],
    },
  ],
}

const data: FormsExport = {
  slug: 'sample-form',
  complete: true,
  versions: { a: { number: 1, definition: v1 }, b: { number: 2, definition: v2 } },
  responses: [
    {
      id: 'r2',
      stage: 'received',
      receivedAt: 200,
      versionId: 'b',
      address: 'sample.fox@example.org',
      answers: { name: 'Sample "Fox"', colour: 'g', pets: [{ pet: 'Rex' }, { pet: 'Tibbles' }] },
    },
    {
      id: 'r1',
      stage: 'done',
      receivedAt: 100,
      versionId: 'a',
      address: null,
      answers: { name: '=HYPERLINK("http://example.com")', colour: 'b', old: 'Kept' },
    },
  ],
}

const parse = (csv: string) =>
  csv
    .replace(/^\uFEFF/, '')
    .trimEnd()
    .split('\r\n')

describe('formsExportCsv', () => {
  const lines = parse(formsExportCsv(data, t, at))

  it('starts with a byte order mark, so spreadsheets read UTF-8', () => {
    expect(formsExportCsv(data, t, at).charCodeAt(0)).toBe(0xfeff)
  })

  it('has fixed columns, then the newest version’s questions, then older ones', () => {
    expect(lines[0]).toBe(
      [
        'forms.responses.export.columns.response',
        'forms.responses.export.columns.received',
        'forms.responses.export.columns.stage',
        'forms.responses.export.columns.version',
        'forms.responses.export.columns.address',
        'What should we call you?',
        'Favourite colour',
        'forms.responses.export.group_column{"group":"Pets","question":"Pet name"}',
        'A question only version 1 asked',
      ]
        .map(csvCell)
        .join(','),
    )
  })

  it('reads each answer back against its own version, newest response first', () => {
    expect(lines[1]).toBe(
      [
        'r2',
        'at 200',
        'forms.responses.stage_received',
        '2',
        'sample.fox@example.org',
        'Sample "Fox"',
        'Green',
        'Rex; Tibbles',
        '',
      ]
        .map(csvCell)
        .join(','),
    )
    // Version 1's own option label and stage name, and its question only it asked.
    expect(lines[2]).toContain(csvCell('Blue'))
    expect(lines[2]).toContain(csvCell('Finished'))
    expect(lines[2]).toContain(csvCell('Kept'))
  })

  it('never lets a spreadsheet run an answer as a formula', () => {
    expect(lines[2]).toContain(csvCell(`'=HYPERLINK("http://example.com")`))
    expect(lines[2]).not.toContain('",=')
  })

  it('shows hidden direction characters as their code', () => {
    const tricky = { ...data, responses: [{ ...data.responses[0]!, answers: { name: 'a‮b' } }] }
    expect(formsExportCsv(tricky, t, at)).toContain('a[U+202E]b')
  })
})

describe('csvCell', () => {
  it('quotes every cell and doubles quotes inside it', () => {
    expect(csvCell('say "hi", then go')).toBe('"say ""hi"", then go"')
  })

  it.each(['=1+1', '+44', '-1', '@sum', '\tx', '\rx'])('makes %j text', (text) => {
    expect(csvCell(text)).toBe(`"'${text}"`)
  })
})

describe('formsExportName', () => {
  it('names the file by the form and the day in the UK', () => {
    expect(formsExportName('sample-form', new Date('2026-06-30T23:30:00Z'))).toBe(
      'sample-form-responses-2026-07-01.csv',
    )
  })
})
