// The shared case set (cases.ts), run in the Worker runtime (workerd). The builder's preview and
// the public page import the same engine files, so these cases are the contract between them.
import { describe, expect, it } from 'vitest'
import { evaluate, parseDefinition, checkDefinition } from '../../../shared/forms/engine'
import { CASES, CASE_TODAY, differences } from './cases'

describe('the forms engine: the shared case set', () => {
  for (const c of CASES) {
    it(c.name, () => {
      expect(
        differences(c, evaluate(c.definition, c.answers, { today: CASE_TODAY, ...c.context })),
      ).toEqual([])
    })
  }
  it('every definition in the case set matches the format and has no problems', () => {
    for (const definition of new Set(CASES.map((c) => c.definition))) {
      expect(parseDefinition(definition)).toMatchObject({ ok: true })
      expect(checkDefinition(definition)).toEqual([])
    }
  })
})
