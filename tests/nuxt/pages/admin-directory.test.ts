import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { defineEventHandler, setResponseStatus } from 'h3'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Directory from '../../../app/pages/admin/directory/index.vue'

// The directory (#234) as one page: groups down the side, managers above members, and a profile
// in a slide-over. Against a mocked route, with made-up people only.
const TEAM = { id: 'g-team', slug: 'team', name: 'Sample Team', kind: 'team' as const }
const GROUP = { id: 'g-group', slug: 'sample', name: 'Sample Group', kind: 'local_group' as const }
const EMPTY = { id: 'g-empty', slug: 'other', name: 'Other Group', kind: 'local_group' as const }
const ash = { id: 'p-ash', callName: 'Test Ash' }
const birch = { id: 'p-birch', callName: 'Test Birch' }
const cedar = { id: 'p-cedar', callName: 'Test Cedar' }
const dell = { id: 'p-dell', callName: 'Test Dell' }

const DIRECTORY = {
  ok: true,
  people: [
    {
      ...ash,
      roles: [{ role: 'organiser', group: GROUP }],
      groups: [{ ...GROUP, member: 'manager' }],
    },
    {
      ...birch,
      roles: [{ role: 'helper', group: GROUP }],
      groups: [{ ...GROUP, member: 'member' }],
    },
    {
      ...cedar,
      roles: [{ role: 'central_team', group: null }],
      groups: [{ ...TEAM, member: 'manager' }],
    },
    { ...dell, roles: [], groups: [{ ...EMPTY, member: 'member' }] },
  ],
  groups: [
    {
      ...TEAM,
      roles: [{ role: 'central_team', group: null }],
      managers: [cedar],
      members: [],
      subgroups: [GROUP, EMPTY],
      parents: [],
    },
    { ...GROUP, roles: [], managers: [ash], members: [birch], subgroups: [], parents: [TEAM] },
    { ...EMPTY, roles: [], managers: [], members: [dell], subgroups: [], parents: [TEAM] },
  ],
}

// A group nobody manages between two that are managed, where the subgroup's manager sorts first
// (Theo, #405): the note must name the manager above, not the one below.
const TOP = { id: 'g-top', slug: 'top', name: 'Sample Top', kind: 'team' as const }
const MID = { id: 'g-mid', slug: 'mid', name: 'Sample Middle', kind: 'team' as const }
const maple = { id: 'p-maple', callName: 'Test Maple' }
const aaron = { id: 'p-aaron', callName: 'Test Aaron' }
const NESTED = {
  ok: true,
  people: [
    { ...aaron, roles: [], groups: [{ ...GROUP, member: 'manager' }] },
    { ...birch, roles: [], groups: [{ ...GROUP, member: 'member' }] },
    { ...maple, roles: [], groups: [{ ...TOP, member: 'manager' }] },
  ],
  groups: [
    { ...TOP, roles: [], managers: [maple], members: [], subgroups: [MID], parents: [] },
    { ...MID, roles: [], managers: [], members: [], subgroups: [GROUP], parents: [TOP] },
    { ...GROUP, roles: [], managers: [aaron], members: [birch], subgroups: [], parents: [MID] },
  ],
}

let refusal: { status: number; error: string } | null
let reads = 0
let nested = false
let wrappers: { unmount: () => void }[] = []
beforeEach(() => {
  refusal = null
  reads = 0
  nested = false
})
afterEach(() => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers = []
})

registerEndpoint('/api/admin/directory', {
  method: 'GET',
  handler: defineEventHandler((event) => {
    if (refusal) {
      setResponseStatus(event, refusal.status)
      return { ok: false, error: refusal.error }
    }
    reads++
    return nested ? NESTED : DIRECTORY
  }),
})

async function mount(route = '/admin/directory') {
  const page = await mountSuspended(Directory, { route, attachTo: document.body })
  wrappers.push(page)
  await flushPromises()
  return page
}
const rowOf = (page: Awaited<ReturnType<typeof mount>>, name: string) =>
  page.findAll('tbody tr').find((row) => row.get('.directory-name__text').text() === name)

describe('the directory', () => {
  it('lists everyone with their roles and who they report to', async () => {
    const page = await mount()
    expect(page.get('h2').text()).toBe('Everyone')
    expect(page.findAll('tbody .directory-name__text').map((cell) => cell.text())).toEqual([
      'Test Ash',
      'Test Birch',
      'Test Cedar',
      'Test Dell',
    ])
    expect(rowOf(page, 'Test Birch')!.findAll('td')[1]!.text()).toBe('Test Ash')
    expect(rowOf(page, 'Test Ash')!.findAll('td')[1]!.text()).toBe('Test Cedar')
    expect(rowOf(page, 'Test Cedar')!.findAll('td')[1]!.text()).toBe('Nobody above them')
    // A group nobody manages: its members report to the nearest managers above it.
    expect(rowOf(page, 'Test Dell')!.findAll('td')[1]!.text()).toBe('Test Cedar')
    // The side lists each group under the one it sits inside, with how many are in it.
    const nav = page.findAll('.directory__nav a').map((link) => link.text())
    expect(nav).toEqual([
      'Everyone44 people',
      'Sample Team44 people',
      'Sample Group22 people',
      'Other Group11 person',
    ])
    // Only the group being looked at is marked as the current one.
    expect(page.findAll('.directory__nav [aria-current]').map((link) => link.text())).toEqual([
      'Everyone44 people',
    ])
  })

  it('shows who manages a group above its members', async () => {
    const page = await mount('/admin/directory?group=sample')
    expect(page.get('h2').text()).toBe('Sample Group')
    expect(page.text()).toContain('Sits inside Sample Team.')
    const [managers, members] = page.findAll('section section')
    expect(managers!.get('h3').text()).toBe('Managed by')
    expect(managers!.text()).toContain('Test Ash')
    expect(members!.get('h3').text()).toBe('Members')
    expect(members!.findAll('tbody .directory-name__text').map((cell) => cell.text())).toEqual([
      'Test Birch',
    ])
  })

  it('says who looks after a group nobody manages', async () => {
    const page = await mount('/admin/directory?group=other')
    expect(page.text()).toContain(
      'Nobody manages Other Group yet. Its volunteers report to Test Cedar for now.',
    )
  })

  it('names the managers above a group nobody manages, not those below it (Theo, #405)', async () => {
    nested = true
    const page = await mount('/admin/directory?group=mid')
    expect(page.text()).toContain(
      'Nobody manages Sample Middle yet. Its volunteers report to Test Maple for now.',
    )
  })

  it('reads the directory once for the page and its slide-over (Theo, #405)', async () => {
    await mount('/admin/directory?person=p-birch')
    await flushPromises()
    expect(reads).toBe(1)
  })

  it('searches by name or role, and offers everyone when a group has no match', async () => {
    const page = await mount('/admin/directory?group=sample&q=organiser')
    expect(page.text()).toContain('Showing 1 of 2')
    const none = await mount('/admin/directory?group=sample&q=dell')
    expect(none.text()).toContain('Nobody here matches that')
    expect(none.findAll('button').some((b) => b.text() === 'Search everyone instead')).toBe(true)
  })

  it('shows people as cards when asked', async () => {
    const page = await mount('/admin/directory?view=cards')
    expect(page.find('table').exists()).toBe(false)
    expect(page.findAll('.directory-card')).toHaveLength(4)
    expect(page.get('[aria-pressed="true"]').text()).toBe('Cards')
  })

  it('opens a profile with the reporting line', async () => {
    await mount('/admin/directory?person=p-birch')
    await flushPromises()
    const dialog = document.querySelector('[role="dialog"]')!
    expect(dialog.textContent).toContain('Test Birch')
    const line = [...dialog.querySelectorAll('.directory-line li')].map((li) =>
      li.textContent!.trim(),
    )
    expect(line).toEqual(['Test Cedar', 'Test Ash', 'Test Birch'])
  })

  it('says why when the directory is refused', async () => {
    refusal = { status: 403, error: 'forbidden' }
    const page = await mount()
    expect(page.get('[role="alert"]').text()).not.toBe('')
    expect(page.find('table').exists()).toBe(false)
  })

  it('has no automatically detectable accessibility failures', async () => {
    const page = await mount('/admin/directory?group=sample')
    const results = await axe.run(page.element as HTMLElement, {
      rules: { region: { enabled: false } },
    })
    expect(results.violations).toEqual([])
  })
})
