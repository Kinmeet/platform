import { describe, expect, it } from 'vitest'
import { orgChart } from '../../../shared/directory/org-chart'
import {
  reportingLines,
  type ReportingGroup,
  type ReportingPerson,
} from '../../../shared/directory/reporting'

// The org chart's shape, from made-up people and groups only.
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
  group('board', ['chair']),
  group('central', ['chair']),
  group('all-groups', ['groups-lead'], ['central']),
  group('sample', ['organiser'], ['all-groups']),
  group('empty', [], ['all-groups']),
]
const people = [
  person('chair', [
    ['board', 'manager'],
    ['central', 'manager'],
  ]),
  person('trustee', [['board', 'member']]),
  person('groups-lead', [
    ['central', 'member'],
    ['all-groups', 'manager'],
  ]),
  person('developer', [['central', 'member']]),
  person('organiser', [['sample', 'manager']]),
  person('helper', [['sample', 'member']]),
  person('contact', [['sample', 'member']]),
  person('lone-helper', [['empty', 'member']]),
]
const ids = people.map((p) => p.id)
const lines = reportingLines(people, groups)

describe('the org chart', () => {
  it('nests people under who they report to, stacking those with nobody under them', () => {
    expect(orgChart(ids, lines)).toEqual([
      {
        kind: 'person',
        id: 'chair',
        children: [
          {
            kind: 'person',
            id: 'groups-lead',
            children: [
              {
                kind: 'person',
                id: 'organiser',
                children: [{ kind: 'stack', ids: ['helper', 'contact'] }],
              },
              {
                kind: 'vacancy',
                groupId: 'empty',
                managerId: 'groups-lead',
                children: [{ kind: 'stack', ids: ['lone-helper'] }],
              },
            ],
          },
          { kind: 'stack', ids: ['trustee', 'developer'] },
        ],
      },
    ])
  })

  it('leaves out people shown on the board, unless someone reports to them', () => {
    const chart = orgChart(ids, lines, new Set(['chair', 'trustee']))
    expect(chart[0]).toMatchObject({ kind: 'person', id: 'chair' })
    expect(JSON.stringify(chart)).not.toContain('"trustee"')
  })

  it('shows each person once, under the first person they report to', () => {
    const shared = [group('sample', ['one', 'two'])]
    const team = [
      person('one', [['sample', 'manager']]),
      person('two', [['sample', 'manager']]),
      person('member', [['sample', 'member']]),
    ]
    const chart = orgChart(
      team.map((p) => p.id),
      reportingLines(team, shared),
    )
    expect(chart).toEqual([
      { kind: 'person', id: 'one', children: [{ kind: 'stack', ids: ['member'] }] },
      { kind: 'stack', ids: ['two'] },
    ])
  })

  it('is empty with nobody in it', () => {
    expect(orgChart([], reportingLines([], []))).toEqual([])
  })

  it('still shows people whose reporting lines loop, each once (Theo, #410)', () => {
    // A manages g1, which sits inside g2; B manages g2 and g3, which sits inside g4; A manages g4.
    const looped = [
      group('g1', ['a'], ['g2']),
      group('g2', ['b']),
      group('g3', ['b'], ['g4']),
      group('g4', ['a']),
    ]
    const team = [
      person('a', [
        ['g1', 'manager'],
        ['g4', 'manager'],
      ]),
      person('b', [
        ['g2', 'manager'],
        ['g3', 'manager'],
      ]),
      person('member', [['g1', 'member']]),
    ]
    const teamIds = team.map((p) => p.id)
    const loopLines = reportingLines(team, looped)
    expect(teamIds.every((id) => (loopLines.reportsTo.get(id) ?? []).length > 0)).toBe(true)
    const placed = JSON.stringify(orgChart(teamIds, loopLines)).match(/"(a|b|member)"/g) ?? []
    expect(placed.sort()).toEqual(['"a"', '"b"', '"member"'])
  })

  it('leaves out a board member whose only reports are on the board too (Theo, #410)', () => {
    const board = [group('board', ['chair']), group('sample', ['organiser'])]
    const team = [
      person('chair', [['board', 'manager']]),
      person('trustee-one', [['board', 'member']]),
      person('trustee-two', [['board', 'member']]),
      person('organiser', [['sample', 'manager']]),
    ]
    const chart = orgChart(
      team.map((p) => p.id),
      reportingLines(team, board),
      new Set(['chair', 'trustee-one', 'trustee-two']),
    )
    expect(chart).toEqual([{ kind: 'stack', ids: ['organiser'] }])
  })
})
