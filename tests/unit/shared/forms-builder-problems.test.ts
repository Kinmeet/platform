import { describe, expect, it } from 'vitest'
import { problemKey, problemTarget, problemsByTarget } from '../../../shared/forms/builder/problems'

describe('builder problems (ADR-0011, #173)', () => {
  it('finds what each problem is about', () => {
    expect(problemTarget('q-abc123')).toBe('q-abc123')
    expect(problemTarget('item:q-abc123.label')).toBe('q-abc123')
    expect(problemTarget('item:q-abc123.option:o2')).toBe('q-abc123')
    expect(problemTarget('page:page-1.title')).toBe('page-1')
    expect(problemTarget('form.title')).toBe('form')
    expect(problemTarget('form')).toBe('form')
    expect(problemTarget('settings.readers')).toBe('settings')
  })

  it('groups problems by place and names their message', () => {
    const grouped = problemsByTarget([
      { level: 'error', code: 'no-label', at: 'q-1' },
      { level: 'error', code: 'copy', at: 'item:q-1.help', params: { problem: 'banned_term' } },
      { level: 'error', code: 'no-readers', at: 'settings.readers' },
    ])
    expect(grouped.get('q-1')?.map((p) => p.code)).toEqual(['no-label', 'copy'])
    expect(grouped.get('settings')?.map(problemKey)).toEqual(['forms.builder.problems.no-readers'])
  })
})
