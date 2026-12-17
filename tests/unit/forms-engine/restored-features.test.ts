// File questions and facts and attributes, brought back into the engine at the founder's request
// (ADR-0011 amendment, #332). The policy keeps them off live forms until the server runs them
// (policy.test.ts); these are the engine's own rules. All data is made up.
import { describe, expect, it } from 'vitest'
import {
  checkDefinition,
  evaluate,
  kindOfQuestion,
  operatorsFor,
} from '../../../shared/forms/engine'
import type { Condition, Definition, FileRef, Question } from '../../../shared/forms/engine'
import { FILE_MAX } from '../../../shared/forms/engine/validation'

const today = '2026-12-15'
const q = (id: string, type: Question['type'], more: Partial<Question> = {}): Question => ({
  kind: 'question',
  id,
  key: id,
  type,
  label: id,
  dataClass: 'personal',
  ...more,
})
const form = (items: Question[]): Definition => ({
  format: 1,
  pages: [{ id: 'p', title: 'Page', items }],
})
const file = (n: number, more: Partial<FileRef> = {}): FileRef => ({
  id: `file-${n}`,
  name: `sample-${n}.pdf`,
  size: 1000,
  type: 'application/pdf',
  ...more,
})
const issues = (question: Question, value: unknown) =>
  evaluate(form([question]), { [question.id]: value as never }, { today }).issues[question.id] ?? []

describe('file questions', () => {
  it('take a list of files the browser describes', () => {
    expect(issues(q('f', 'file'), [file(1), file(2)])).toEqual([])
  })
  it('refuse anything that is not a list of well-formed files', () => {
    for (const bad of [
      'sample.pdf',
      file(1),
      [{ ...file(1), size: -1 }],
      [{ ...file(1), size: 1.5 }],
      [{ ...file(1), name: '' }],
      [{ ...file(1), name: 'n'.repeat(FILE_MAX.name + 1) }],
      [{ ...file(1), id: 'i'.repeat(FILE_MAX.id + 1) }],
      [{ ...file(1), url: 'https://example.com/x' }],
      [file(1), file(1)],
    ])
      expect(issues(q('f', 'file'), bad), JSON.stringify(bad).slice(0, 40)).toEqual([
        { rule: 'type' },
      ])
  })
  it('refuse a file whose description carries a prototype key', () => {
    for (const key of ['__proto__', 'constructor']) {
      const parsed = JSON.parse(`[${JSON.stringify(file(1)).slice(0, -1)},"${key}":{}}]`)
      expect(issues(q('f', 'file'), parsed), key).toEqual([{ rule: 'type' }])
    }
  })
  it('never take more files than the engine allows', () => {
    const many = Array.from({ length: FILE_MAX.files + 1 }, (_, n) => file(n))
    expect(issues(q('f', 'file'), many)).toEqual([
      { rule: 'maxFiles', params: { max: FILE_MAX.files } },
    ])
  })
  it('check the kinds, size and number of files', () => {
    const ruled = q('f', 'file', {
      validation: [
        { rule: 'fileTypes', value: ['.pdf', 'image/*'] },
        { rule: 'maxFileSize', value: 5000 },
        { rule: 'maxFiles', value: 2 },
      ],
    })
    expect(issues(ruled, [file(1), file(2, { name: 'p.png', type: 'image/png' })])).toEqual([])
    expect(issues(ruled, [file(1, { name: 'notes.docx', type: 'application/msword' })])).toEqual([
      { rule: 'fileTypes', params: { types: '.pdf, image/*' } },
    ])
    expect(issues(ruled, [file(1, { size: 5001 })])).toEqual([
      { rule: 'maxFileSize', params: { max: 5000 } },
    ])
    expect(issues(ruled, [file(1), file(2), file(3)])).toEqual([
      { rule: 'maxFiles', params: { max: 2 } },
    ])
  })
  it('are asked about only as answered or not', () => {
    expect(kindOfQuestion({ type: 'file' })).toBe('other')
    expect(operatorsFor('other')).toEqual(['answered', 'empty'])
  })
  it('refuse file rules that make no sense before publishing', () => {
    const codes = (validation: Question['validation']) =>
      checkDefinition(form([q('f', 'file', { validation })])).map((p) => p.code)
    expect(codes([{ rule: 'fileTypes', value: ['.pdf', 'image/png', 'image/*'] }])).toEqual([])
    for (const value of [[], ['pdf'], ['<script>'], 'image/*'])
      expect(codes([{ rule: 'fileTypes', value: value as never }])).toEqual(['wrong-rule'])
    expect(codes([{ rule: 'maxFiles', value: FILE_MAX.files + 1 }])).toEqual(['wrong-rule'])
    expect(codes([{ rule: 'maxFiles', value: 0 }])).toEqual(['wrong-rule'])
    expect(codes([{ rule: 'maxFileSize', value: 0 }])).toEqual(['wrong-rule'])
    expect(
      checkDefinition(
        form([q('t', 'text.short', { validation: [{ rule: 'maxFiles', value: 1 }] })]),
      ).map((p) => p.code),
    ).toEqual(['wrong-rule'])
  })
})

describe('facts and attributes', () => {
  const when = (left: object, right: unknown = true): Condition =>
    ({ left, op: 'is', right: { value: right } }) as Condition
  const shown = (left: object, context: Parameters<typeof evaluate>[2]) =>
    evaluate(form([q('a', 'text.short', { visibleWhen: when(left) })]), {}, context).visible.a

  it('read what the server resolved', () => {
    expect(shown({ fact: 'member.active' }, { today, facts: { 'member.active': true } })).toBe(true)
    expect(shown({ fact: 'member.active' }, { today, facts: { 'member.active': false } })).toBe(
      false,
    )
    expect(shown({ attribute: 'group.open' }, { today, attributes: { 'group.open': true } })).toBe(
      true,
    )
  })
  it('are empty, so a comparison is false, when the server resolved nothing', () => {
    expect(shown({ fact: 'member.active' }, { today })).toBe(false)
    expect(shown({ attribute: 'group.open' }, { today, attributes: {} })).toBe(false)
    expect(shown({ fact: 'member.active' }, { today, facts: { 'member.active': null } })).toBe(
      false,
    )
  })
  it('never read a name off the object prototype', () => {
    const def = form([
      q('a', 'text.short', { visibleWhen: { left: { fact: 'constructor' }, op: 'answered' } }),
    ])
    expect(evaluate(def, {}, { today, facts: {} }).visible.a).toBe(false)
    const proto = form([
      q('a', 'text.short', { visibleWhen: { left: { fact: '__proto__' }, op: 'answered' } }),
    ])
    expect(evaluate(proto, {}, { today, facts: {} }).visible.a).toBe(false)
    expect(evaluate(proto, {}, { today, attributes: {} }).visible.a).toBe(false)
  })
  it('are checked against the names the platform declares, when it declares them', () => {
    const def = form([q('a', 'text.short', { visibleWhen: when({ fact: 'member.active' }) })])
    expect(checkDefinition(def).map((p) => p.code)).toEqual([])
    expect(checkDefinition(def, { facts: ['member.active'] }).map((p) => p.code)).toEqual([])
    expect(checkDefinition(def, { facts: [] })).toMatchObject([
      { code: 'unknown-fact', params: { reference: 'member.active' } },
    ])
    const attr = form([q('a', 'text.short', { visibleWhen: when({ attribute: 'group.open' }) })])
    expect(checkDefinition(attr, { attributes: [] }).map((p) => p.code)).toEqual(['unknown-fact'])
  })
})
