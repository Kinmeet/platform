// Editing a form's stages and the moves between them, as the builder does, without a page (#215).
// Made-up stage names only.
import { describe, expect, it } from 'vitest'
import {
  addStage,
  addTransition,
  changeStage,
  changeTransition,
  changeWorkflow,
  freshKey,
  moveStage,
  removeStage,
  removeTransition,
  removeWorkflow,
  setStageStatus,
  startWorkflow,
  type StarterWords,
} from '../../../shared/forms/builder/edit'
import { checkDefinition, parseDefinition } from '../../../shared/forms/engine'
import type { Definition } from '../../../shared/forms/engine'

const plain = (): Definition => ({
  format: 1,
  pages: [{ id: 'p1', title: 'One', items: [] }],
})
const words: StarterWords = (key) => `Made-up ${key}`
const started = () => startWorkflow(plain(), words)
const stageKeys = (def: Definition) => def.workflow?.stages.map((s) => s.key)
const moveKeys = (def: Definition) => def.workflow?.transitions.map((m) => m.key)
const reasons = (def: Definition) =>
  def.workflow?.transitions.map((m) => [m.key, m.needsReason] as const)

describe('freshKey', () => {
  it('counts on from how many there are, and skips a key already taken', () => {
    expect(freshKey('stage', [])).toBe('stage_1')
    expect(freshKey('stage', ['received', 'in_review'])).toBe('stage_3')
    expect(freshKey('move', ['move_2', 'move_3'])).toBe('move_4')
  })
})

describe('starting and removing stages', () => {
  it('starts with received, in review and the two decisions, in the words given', () => {
    const def = started()
    expect(stageKeys(def)).toEqual(['received', 'in_review', 'approved', 'declined'])
    expect(def.workflow!.stages.map((s) => s.kind)).toEqual([
      'pending',
      'in_review',
      'approved',
      'declined',
    ])
    expect(def.workflow!.stages[0]!.name).toBe('Made-up received')
    expect(moveKeys(def)).toEqual(['start_review', 'approve', 'decline'])
    expect(def.workflow!.transitions.every((m) => m.who === 'staff')).toBe(true)
    // Each decision asks for a reason; starting review does not.
    expect(reasons(def)).toEqual([
      ['start_review', undefined],
      ['approve', true],
      ['decline', true],
    ])
    expect(parseDefinition(def).ok).toBe(true)
    expect(checkDefinition(def)).toEqual([])
  })

  it('takes the whole workflow away, not an empty one', () => {
    const def = removeWorkflow(started())
    expect(def.workflow).toBeUndefined()
    expect('workflow' in def).toBe(false)
  })

  it('never changes the definition it was given, whichever edit is made', () => {
    const before = started()
    const frozen = JSON.stringify(before)
    // Every exported edit of the workflow, each with a change it would make on its input.
    const edits: ((def: Definition) => Definition)[] = [
      (def) => changeWorkflow(def, (w) => w.stages.pop()),
      (def) => startWorkflow(def, words),
      (def) => removeWorkflow(def),
      (def) => changeStage(def, 'approved', (s) => (s.kind = 'in_review')),
      (def) => addStage(def),
      (def) => moveStage(def, 'approved', -1),
      (def) => removeStage(def, 'in_review'),
      (def) => setStageStatus(def, 'received', 'Made-up status'),
      (def) => changeTransition(def, 'start_review', (m) => (m.to = 'approved')),
      (def) => addTransition(def),
      (def) => removeTransition(def, 'approve'),
    ]
    expect(edits).toHaveLength(11)
    for (const edit of edits) {
      expect(edit(before)).not.toBe(before)
      expect(JSON.stringify(before)).toBe(frozen)
    }
  })
})

describe('changing the workflow', () => {
  it('tidies every move after any change, not only the one edited', () => {
    // Made before the rule: a decision with no flag, and a move that is no decision with one.
    const def: Definition = {
      ...plain(),
      workflow: {
        stages: [
          { key: 'new', name: 'Made-up new', kind: 'pending' },
          { key: 'yes', name: 'Made-up yes', kind: 'approved' },
          { key: 'look', name: 'Made-up look', kind: 'in_review' },
        ],
        transitions: [
          { key: 'accept', from: 'new', to: 'yes', label: 'Made-up accept', who: 'staff' },
          {
            key: 'peek',
            from: 'new',
            to: 'look',
            label: 'Made-up peek',
            who: 'staff',
            needsReason: true,
          },
        ],
      },
    }
    expect(reasons(changeWorkflow(def, () => {}))).toEqual([
      ['accept', true],
      ['peek', undefined],
    ])
    // Made-up yes stops being a decision, so its move stops asking.
    expect(reasons(changeStage(def, 'yes', (s) => (s.kind = 'in_review')))).toEqual([
      ['accept', undefined],
      ['peek', undefined],
    ])
    // A move pointed at a decision starts asking.
    expect(reasons(changeTransition(def, 'peek', (m) => (m.to = 'yes')))).toEqual([
      ['accept', true],
      ['peek', true],
    ])
  })

  it('adds a stage to a form with none, so the workflow starts', () => {
    const def = addStage(plain())
    expect(def.workflow!.stages).toEqual([{ key: 'stage_1', name: '', kind: 'pending' }])
    expect(def.workflow!.transitions).toEqual([])
  })
})

describe('stages', () => {
  it('adds an unnamed, waiting stage at the end with a key of its own', () => {
    const def = addStage(addStage(started()))
    expect(stageKeys(def)).toEqual([
      'received',
      'in_review',
      'approved',
      'declined',
      'stage_5',
      'stage_6',
    ])
    expect(def.workflow!.stages.at(-1)).toEqual({ key: 'stage_6', name: '', kind: 'pending' })
  })

  it('moves a stage up or down, and not past either end', () => {
    expect(stageKeys(moveStage(started(), 'approved', -1))).toEqual([
      'received',
      'approved',
      'in_review',
      'declined',
    ])
    expect(stageKeys(moveStage(started(), 'received', 1))).toEqual([
      'in_review',
      'received',
      'approved',
      'declined',
    ])
    const def = started()
    expect(moveStage(def, 'received', -1)).toBe(def)
    expect(moveStage(def, 'declined', 1)).toBe(def)
    expect(moveStage(def, 'nowhere', 1)).toBe(def)
  })

  it('takes a stage away with every move to or from it', () => {
    const def = removeStage(started(), 'in_review')
    expect(stageKeys(def)).toEqual(['received', 'approved', 'declined'])
    expect(moveKeys(def)).toEqual([])
    const kept = removeStage(started(), 'declined')
    expect(moveKeys(kept)).toEqual(['start_review', 'approve'])
    const same = started()
    expect(removeStage(same, 'nowhere')).toBe(same)
  })

  it('takes the workflow away with its last stage', () => {
    expect(removeStage(addStage(plain()), 'stage_1').workflow).toBeUndefined()
  })

  it('changes one stage by its key, and leaves the key alone', () => {
    const def = changeStage(started(), 'in_review', (s) => (s.name = 'Made-up looking'))
    expect(def.workflow!.stages[1]).toMatchObject({ key: 'in_review', name: 'Made-up looking' })
    expect(def.workflow!.stages[0]!.name).toBe('Made-up received')
  })

  it('sets a stage’s status words, and takes them away when left empty', () => {
    const set = setStageStatus(started(), 'received', 'Made-up status')
    expect(set.workflow!.stages[0]!.status).toBe('Made-up status')
    const cleared = setStageStatus(set, 'received', '')
    expect('status' in cleared.workflow!.stages[0]!).toBe(false)
  })
})

describe('moves between stages', () => {
  it('adds an unlabelled staff move from the first stage to the second', () => {
    const def = addTransition(started())
    expect(def.workflow!.transitions.at(-1)).toEqual({
      key: 'move_4',
      from: 'received',
      to: 'in_review',
      label: '',
      who: 'staff',
    })
  })

  it('adds no move until there are two stages', () => {
    const none = plain()
    expect(addTransition(none)).toBe(none)
    const one = addStage(plain())
    expect(addTransition(one)).toBe(one)
  })

  it('asks for a reason on a new move only once it leads to a decision', () => {
    // Accepted first and declined second, so the new move is a decision from the start.
    const decided = moveStage(moveStage(started(), 'approved', -2), 'declined', -2)
    expect(stageKeys(decided)?.slice(0, 2)).toEqual(['approved', 'declined'])
    expect(addTransition(decided).workflow!.transitions.at(-1)!.needsReason).toBe(true)
    expect(addTransition(started()).workflow!.transitions.at(-1)!.needsReason).toBeUndefined()
  })

  it('takes one move away by its key, and nothing for a key it does not have', () => {
    const def = removeTransition(started(), 'approve')
    expect(moveKeys(def)).toEqual(['start_review', 'decline'])
    expect(stageKeys(def)).toEqual(['received', 'in_review', 'approved', 'declined'])
    const same = started()
    expect(removeTransition(same, 'nowhere')).toBe(same)
  })

  it('changes one move by its key', () => {
    const def = changeTransition(started(), 'start_review', (m) => (m.label = 'Made-up look'))
    expect(def.workflow!.transitions[0]).toMatchObject({
      key: 'start_review',
      label: 'Made-up look',
    })
  })
})
