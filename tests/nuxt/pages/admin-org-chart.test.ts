import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { defineEventHandler, setResponseStatus } from 'h3'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRouter } from '#imports'
import OrgChart from '../../../app/pages/admin/directory/org-chart.vue'

// The org chart (#234): the board, then who reports to whom, from the directory's mocked route.
// Made-up people only.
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
      roles: [{ role: 'group_safeguarding_contact', group: GROUP }],
      groups: [{ ...GROUP, member: 'member' }],
    },
    {
      ...cedar,
      roles: [
        { role: 'trustee', group: null },
        { role: 'central_team', group: null },
      ],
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

let refusal: { status: number; error: string } | null
let wrappers: { unmount: () => void }[] = []
beforeEach(() => {
  refusal = null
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
    return DIRECTORY
  }),
})

async function mount(route = '/admin/directory/org-chart') {
  const page = await mountSuspended(OrgChart, { route, attachTo: document.body })
  wrappers.push(page)
  await flushPromises()
  return page
}
const names = (page: Awaited<ReturnType<typeof mount>>, selector: string) =>
  page.findAll(`${selector} .org-person__name`).map((name) => name.text())

describe('the org chart', () => {
  it('shows the board, then who reports to whom', async () => {
    const page = await mount()
    expect(page.get('h1').text()).toBe('Org chart')
    expect(names(page, '.org-board')).toEqual(['Test Cedar'])
    // Test Cedar is on the board and has people reporting to them, so leads the chart too.
    const top = page.get('.org-tree > .org-item > .org-person')
    expect(top.text()).toContain('Test Cedar')
    const ash = page.get('.org-tree > .org-item > .org-branch > .org-item > .org-person')
    expect(ash.text()).toContain('Test Ash')
    expect(ash.text()).toContain('Organiser for Sample Group')
    // Test Birch has nobody under them, so sits in Test Ash's stack.
    expect(names(page, '.org-stack')).toContain('Test Birch')
  })

  it('shows a group nobody manages as a gap, with who its volunteers report to for now', async () => {
    const page = await mount()
    const vacancy = page.get('.org-vacancy')
    expect(vacancy.text()).toContain('Nobody manages Other Group yet.')
    expect(vacancy.text()).toContain('Its volunteers report to Test Cedar for now.')
    expect(vacancy.element.parentElement!.textContent).toContain('Test Dell')
  })

  it('highlights a search match and their line up to the top', async () => {
    const page = await mount('/admin/directory/org-chart?q=birch')
    expect(page.text()).toContain('1 person matches. Their reporting line is highlighted.')
    expect(names(page, '.org-person--match')).toEqual(['Test Birch'])
    expect(names(page, '.org-person--line')).toEqual(
      expect.arrayContaining(['Test Cedar', 'Test Ash', 'Test Birch']),
    )
    expect(names(page, '.org-person--dim')).toEqual(['Test Dell'])
    // The board marks the line the same way as the tree (Robin, #410).
    expect(names(page, '.org-board .org-person--line')).toEqual(['Test Cedar'])
  })

  it('follows the address when it changes on its own, as with Back and Forward (D9)', async () => {
    const page = await mount('/admin/directory/org-chart?q=birch')
    const box = () => page.get<HTMLInputElement>('input[type="search"]').element.value
    expect(box()).toBe('birch')
    await useRouter().push('/admin/directory/org-chart?q=ash')
    await flushPromises()
    expect(box()).toBe('ash')
    expect(names(page, '.org-person--match')).toEqual(['Test Ash'])
    await useRouter().push('/admin/directory/org-chart')
    await flushPromises()
    expect(box()).toBe('')
  })

  it('says so when nobody matches', async () => {
    const page = await mount('/admin/directory/org-chart?q=nobody-here')
    expect(page.text()).toContain('Nobody matches that.')
  })

  it('shows who takes safeguarding concerns when asked', async () => {
    const page = await mount('/admin/directory/org-chart?safeguarding=shown')
    expect(names(page, '.org-person--safeguarding')).toEqual(['Test Birch'])
    expect(page.text()).toContain('Safeguarding concerns go straight to the safeguarding lead')
    const off = await mount()
    expect(off.findAll('.org-person--safeguarding')).toHaveLength(0)
  })

  it('opens a person in the slide-over', async () => {
    const page = await mount()
    const ash = page.findAll('button.org-person').find((b) => b.text().includes('Test Ash'))!
    await ash.trigger('click')
    await flushPromises()
    await vi.waitFor(() =>
      expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Test Ash'),
    )
  })

  it('says why when the directory is refused', async () => {
    refusal = { status: 403, error: 'forbidden' }
    const page = await mount()
    expect(page.get('[role="alert"]').text()).not.toBe('')
    expect(page.find('.org-tree').exists()).toBe(false)
  })

  it('has no automatically detectable accessibility failures', async () => {
    const page = await mount('/admin/directory/org-chart?q=ash&safeguarding=shown')
    const results = await axe.run(page.element as HTMLElement, {
      rules: { region: { enabled: false } },
    })
    expect(results.violations).toEqual([])
  })
})
