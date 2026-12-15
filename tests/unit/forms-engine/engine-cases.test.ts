// The shared case set, run in the Worker runtime (workerd). The builder's preview and the public
// page run the same files in the browser, so these cases are the contract between them.
import { describe, expect, it } from 'vitest'
import {
  CASES,
  CASE_TODAY,
  differences,
  evaluate,
  parseDefinition,
  checkDefinition,
} from '../../../shared/forms/engine'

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
