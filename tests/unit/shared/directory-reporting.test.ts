import { describe, expect, it } from 'vitest'
import {
  reportingLines,
  type ReportingGroup,
  type ReportingPerson,
} from '../../../shared/directory/reporting'

// Reporting lines worked out from group managers and nesting, for the directory and the org
// chart. Made-up people and groups only.
const group = (id: string, managers: string[], parents: string[] = []): ReportingGroup => ({
  id,
  managers: managers.map((m) => ({ id: m })),
  parents: parents.map((p) => ({ id: p })),
})
const person = (id: string, groups: [string, 'member' | 'manager'][]): ReportingPerson => ({
  id,
  groups: groups.map(([g, member]) => ({ id: g, member })),
})

const groups = [
  group('board', []),
  group('central', ['chair']),
  group('all-groups', ['groups-lead']),
  group('sample', ['organiser'], ['all-groups']),
  group('empty', [], ['all-groups']),
]
const people = [
  person('chair', [
    ['board', 'member'],
    ['central', 'manager'],
  ]),
  person('trustee', [['board', 'member']]),
  person('groups-lead', [
    ['central', 'member'],
    ['all-groups', 'manager'],
  ]),
  person('organiser', [['sample', 'manager']]),
  person('helper', [['sample', 'member']]),
  person('lone-helper', [['empty', 'member']]),
]

describe('reportingLines', () => {
  const lines = reportingLines(people, groups)
  const to = (id: string) => lines.reportsTo.get(id)

  it('puts a member under the manager of their group', () => {
    expect(to('helper')).toEqual([{ managerId: 'organiser', viaGroupId: null }])
    expect(to('groups-lead')).toEqual([{ managerId: 'chair', viaGroupId: null }])
  })

  it('puts a manager under the manager of the group theirs sits inside', () => {
    expect(to('organiser')).toEqual([{ managerId: 'groups-lead', viaGroupId: null }])
  })

  it('skips up past a group nobody manages, and says which group it skipped', () => {
    expect(to('lone-helper')).toEqual([{ managerId: 'groups-lead', viaGroupId: 'empty' }])
  })

  it('leaves people with nobody above them at the top', () => {
    expect(to('chair')).toEqual([])
    expect(to('trustee')).toEqual([])
  })

  it('lists who reports to each person', () => {
    expect(lines.reportsFrom.get('groups-lead')).toEqual(['organiser', 'lone-helper'])
    expect(lines.reportsFrom.get('chair')).toEqual(['groups-lead'])
    expect(lines.reportsFrom.get('helper')).toEqual([])
  })

  it('follows the line up to the top', () => {
    expect(lines.lineUp('helper')).toEqual(['helper', 'organiser', 'groups-lead', 'chair'])
    expect(lines.lineUp('trustee')).toEqual(['trustee'])
  })

  it('asks every group one level up before going higher, for a group inside two others', () => {
    const nested = reportingLines(
      [person('a', [['child', 'member']])],
      [
        group('child', [], ['left', 'right']),
        group('left', ['l']),
        group('right', [], ['top']),
        group('top', ['t']),
      ],
    )
    expect(nested.reportsTo.get('a')).toEqual([{ managerId: 'l', viaGroupId: 'child' }])
  })

  it('never names someone as their own manager, and stops on a loop', () => {
    const looped = reportingLines(
      [person('x', [['one', 'manager']]), person('y', [['two', 'manager']])],
      [group('one', ['x'], ['two']), group('two', ['y'], ['one'])],
    )
    expect(looped.reportsTo.get('x')).toEqual([{ managerId: 'y', viaGroupId: null }])
    expect(looped.lineUp('x')).toEqual(['x', 'y'])
  })

  it('names who looks after a group nobody manages, from the group itself (Theo, #405)', () => {
    const nested = [
      group('top', ['maple']),
      group('middle', [], ['top']),
      group('inner', ['aaron'], ['middle']),
    ]
    const team = [
      person('maple', [['top', 'manager']]),
      person('aaron', [['inner', 'manager']]),
      person('birch', [['inner', 'member']]),
    ]
    const lines = reportingLines(team, nested)
    // Not the subgroup's own manager, whose name sorts first.
    expect(lines.managersAbove('middle')).toEqual(['maple'])
    expect(lines.managersAbove('inner')).toEqual(['maple'])
    expect(lines.managersAbove('top')).toEqual([])
    expect(lines.managersAbove('not-a-group')).toEqual([])
  })
})
