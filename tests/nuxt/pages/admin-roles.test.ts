import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { clearNuxtData } from '#imports'
import axe from 'axe-core'
import { defineEventHandler } from 'h3'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import RolesList from '../../../app/pages/admin/roles/index.vue'
import RoleEditor from '../../../app/pages/admin/roles/[id].vue'
import type { RoleText, VolunteerRole } from '../../../shared/volunteer-roles'

// Volunteer roles in the admin (ADR-0020): the list, in the site's order, and one role's editor.
// The routes are mocked; the server checks are in tests/unit/server/api/volunteer-roles.test.ts.
// Made-up roles only.
const OPEN_ID = '00000000-0000-4000-8000-00000000r001'
const DRAFT_ID = '00000000-0000-4000-8000-00000000r002'

const text = (title: string, page = true): RoleText => ({
  title,
  summary: `What a ${title.toLowerCase()} does.`,
  tags: [
    { text: 'Volunteer', paid: false },
    { text: 'Paid', paid: true },
  ],
  page: page
    ? {
        apply: `Apply to be a ${title.toLowerCase()}`,
        sections: [{ heading: 'What it involves', body: 'Made-up words.' }],
        glance: [{ label: 'Time', value: 'An evening a month' }],
        next: [{ title: 'We reply', body: 'Within a week.' }],
      }
    : { apply: '', sections: [], glance: [], next: [] },
})

const roles: (VolunteerRole & { form: unknown })[] = [
  {
    id: OPEN_ID,
    slug: 'sample-open',
    status: 'open',
    position: 1,
    revision: 3,
    content: { 'en-GB': text('Sample organiser') },
    form: { id: 'f1', status: 'open', published: true },
  },
  {
    id: DRAFT_ID,
    slug: 'sample-draft',
    status: 'draft',
    position: 2,
    revision: 1,
    content: { 'en-GB': text('Sample helper', false) },
    form: null,
  },
]
let mayPublish = true

beforeEach(() => {
  clearNuxtData()
  mayPublish = true
})

registerEndpoint('/api/admin/me', {
  method: 'GET',
  handler: defineEventHandler(() => ({
    ok: true,
    permissions: ['volunteer_roles.edit'],
    safeguardingUnopened: null,
  })),
})
registerEndpoint('/api/admin/roles', {
  method: 'GET',
  handler: defineEventHandler(() => ({ ok: true, mayPublish, roles })),
})
registerEndpoint(`/api/admin/roles/${OPEN_ID}`, {
  method: 'GET',
  handler: defineEventHandler(() => ({ ok: true, mayPublish, role: roles[0] })),
})
registerEndpoint(`/api/admin/roles/${DRAFT_ID}`, {
  method: 'GET',
  handler: defineEventHandler(() => ({ ok: true, mayPublish, role: roles[1] })),
})

// A save of the draft that the server refuses with problems in two places.
registerEndpoint(`/api/admin/roles/${DRAFT_ID}`, {
  method: 'PUT',
  handler: defineEventHandler((event) => {
    event.node.res.statusCode = 422
    return {
      ok: false,
      error: 'checks_failed',
      problems: [
        { locale: 'en-GB', where: 'title', code: 'banned_term' },
        { locale: 'en-GB', where: 'tags.1', code: 'us_spelling' },
      ],
    }
  }),
})

async function noAxeFailures(element: Element) {
  const results = await axe.run(element, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    // happy-dom has no layout, so contrast is checked in the signed-in browser scan instead.
    rules: { 'color-contrast': { enabled: false } },
  })
  expect(results.violations.map((v) => v.id)).toEqual([])
}

describe('the volunteer roles list', () => {
  it('lists every role in order, with where it shows and its form, and ways to move it', async () => {
    const page = await mountSuspended(RolesList, { route: '/admin/roles', attachTo: document.body })
    await flushPromises()
    const rows = page.findAll('[data-testid="roles-table"] tbody tr')
    expect(rows.map((row) => row.find('th a').text())).toEqual([
      'Sample organiser',
      'Sample helper',
    ])
    expect(rows[0]!.text()).toContain('Open')
    expect(rows[0]!.text()).toContain('Published, taking answers')
    expect(rows[1]!.text()).toContain('Draft')
    expect(rows[1]!.text()).toContain('Not made yet')
    // The first can't go up and the last can't go down; each button names its role.
    const up = rows[0]!.find('button[aria-label="Move Sample organiser up"]')
    expect(up.attributes('disabled')).toBeDefined()
    expect(
      rows[1]!.find('button[aria-label="Move Sample helper down"]').attributes('disabled'),
    ).toBeDefined()
    expect(
      rows[1]!.find('button[aria-label="Move Sample helper up"]').attributes('disabled'),
    ).toBeUndefined()
    await noAxeFailures(page.element as Element)
    page.unmount()
  })
})

describe('adding a role', () => {
  // A POST to add a role, which the server refuses for its address, so the field shows (E4).
  registerEndpoint('/api/admin/roles', {
    method: 'POST',
    handler: defineEventHandler((event) => {
      event.node.res.statusCode = 409
      return { ok: false, error: 'slug_taken' }
    }),
  })

  it('opens from the header in a slide-over, with the web address as a line (E1, E4)', async () => {
    const page = await mountSuspended(RolesList, { route: '/admin/roles', attachTo: document.body })
    await flushPromises()
    // The table scrolls on its own on a phone (D11), and no form sits under it.
    expect(page.find('.admin-table-scroll [data-testid="roles-table"]').exists()).toBe(true)
    expect(page.find('form').exists()).toBe(false)
    await page
      .findAll('button')
      .find((b) => b.text() === 'Add a role')!
      .trigger('click')
    await flushPromises()
    const panel = document.body.querySelector<HTMLElement>('[role="dialog"]')!
    expect(panel.textContent).toContain('Add a role')
    const title = panel.querySelector<HTMLInputElement>('#new-role-title')!
    title.value = 'Sample Treasurer'
    title.dispatchEvent(new Event('input'))
    await flushPromises()
    expect(panel.textContent).toContain('Its page will be at /roles/sample-treasurer')
    expect(panel.querySelector('#new-role-slug')).toBeNull()

    // The server says the address is taken: the field appears with the problem, and takes focus.
    panel.querySelector('form')!.dispatchEvent(new Event('submit'))
    await vi.waitFor(() => expect(panel.querySelector('#new-role-slug')).not.toBeNull())
    expect(panel.textContent).toContain('That web address is already taken by a role or a form.')
    await vi.waitFor(() => expect(document.activeElement?.id).toBe('new-role-slug'))
    expect(panel.querySelector<HTMLInputElement>('#new-role-slug')!.value).toBe('sample-treasurer')
    page.unmount()
  })
})

describe('the role editor', () => {
  it("fills in the role's words, and offers the other places it can show", async () => {
    const page = await mountSuspended(RoleEditor, {
      route: `/admin/roles/${OPEN_ID}`,
      attachTo: document.body,
    })
    await flushPromises()
    expect(page.find('h1').text()).toBe('Sample organiser')
    const values = page
      .findAll('input, textarea')
      .map((el) => (el.element as HTMLInputElement).value)
    expect(values).toEqual(
      expect.arrayContaining([
        'Sample organiser',
        'What a sample organiser does.',
        'Apply to be a sample organiser',
        'What it involves',
        'Made-up words.',
      ]),
    )
    const buttons = page.findAll('button').map((b) => b.text())
    expect(buttons).toEqual(expect.arrayContaining(['Take it off the site', 'List it on the site']))
    expect(buttons).not.toContain('Open applications')
    // Only a draft can be deleted.
    expect(buttons).not.toContain('Delete this role')
    expect(page.text()).toContain('Edit the application form')
    await noAxeFailures(page.element as Element)
    page.unmount()
  })

  it('offers deleting a draft, says it has no form yet, and hides status changes from an editor who may not publish', async () => {
    mayPublish = false
    const page = await mountSuspended(RoleEditor, { route: `/admin/roles/${DRAFT_ID}` })
    await flushPromises()
    const buttons = page.findAll('button').map((b) => b.text())
    expect(buttons).toContain('Delete this role')
    expect(buttons).not.toContain('List it on the site')
    expect(page.text()).toContain('This role has no application form yet')
    expect(page.text()).toContain('sample-draft')
    page.unmount()
  })

  it('links each problem to its field, marks the field and moves focus to the summary', async () => {
    const page = await mountSuspended(RoleEditor, {
      route: `/admin/roles/${DRAFT_ID}`,
      attachTo: document.body,
    })
    await flushPromises()
    await page.find('form').trigger('submit')
    await flushPromises()
    const summary = page.find('#role-problems')
    expect(document.activeElement).toBe(summary.element)
    // The summary is read once, when focused, so it is not a live region.
    expect(summary.attributes('aria-live')).toBeUndefined()
    const links = summary.findAll('a').map((a) => a.attributes('href'))
    expect(links).toEqual(['#role-title', '#role-tags-1-text'])
    for (const id of ['role-title', 'role-tags-1-text']) {
      const field = page.find(`#${id}`)
      expect(field.attributes('aria-invalid'), id).toBe('true')
      const described = field.attributes('aria-describedby') ?? ''
      expect(described, id).not.toBe('')
      expect(document.getElementById(described.split(' ')[0]!)?.textContent).toBeTruthy()
    }
    await noAxeFailures(page.element as Element)
    page.unmount()
  })

  it("clears a field's error once that field changes, and keeps the others", async () => {
    const page = await mountSuspended(RoleEditor, {
      route: `/admin/roles/${DRAFT_ID}`,
      attachTo: document.body,
    })
    await flushPromises()
    await page.find('form').trigger('submit')
    await flushPromises()
    await page.find('#role-title').setValue('Sample helper, changed')
    await flushPromises()
    expect(page.find('#role-title').attributes('aria-invalid')).not.toBe('true')
    expect(page.find('#role-tags-1-text').attributes('aria-invalid')).toBe('true')
    page.unmount()
  })

  it('gives focus back after a save, and to the status heading after a status change (WCAG 2.4.3)', async () => {
    registerEndpoint(`/api/admin/roles/${OPEN_ID}`, {
      method: 'PUT',
      handler: defineEventHandler(() => ({ ok: true, revision: 2 })),
    })
    registerEndpoint(`/api/admin/roles/${OPEN_ID}/status`, {
      method: 'POST',
      handler: defineEventHandler(() => ({ ok: true, revision: 2 })),
    })
    const page = await mountSuspended(RoleEditor, {
      route: `/admin/roles/${OPEN_ID}`,
      attachTo: document.body,
    })
    await flushPromises()
    ;(page.find('#role-save').element as HTMLButtonElement).focus()
    await page.find('form').trigger('submit')
    await flushPromises()
    await vi.waitFor(() => expect(page.find('#role-announcement').text()).not.toBe(''))
    await vi.waitFor(() => expect(document.activeElement?.id).toBe('role-save'))
    const toDraft = page.findAll('.admin-roles__status button')[0]!
    await toDraft.trigger('click')
    await flushPromises()
    await vi.waitFor(() => expect(document.activeElement?.id).toBe('role-status'))
    page.unmount()
  })

  it('does not offer deleting a draft that has an application form', async () => {
    const withForm = { ...roles[1]!, form: { id: 'f2', status: 'draft', published: false } }
    registerEndpoint(`/api/admin/roles/${DRAFT_ID}`, {
      method: 'GET',
      handler: defineEventHandler(() => ({ ok: true, mayPublish, role: withForm })),
    })
    try {
      const page = await mountSuspended(RoleEditor, { route: `/admin/roles/${DRAFT_ID}` })
      await flushPromises()
      expect(page.findAll('button').map((b) => b.text())).not.toContain('Delete this role')
      expect(page.text()).toContain(
        'Keep it as a draft and neither the role nor its form shows on the site.',
      )
      page.unmount()
    } finally {
      registerEndpoint(`/api/admin/roles/${DRAFT_ID}`, {
        method: 'GET',
        handler: defineEventHandler(() => ({ ok: true, mayPublish, role: roles[1] })),
      })
    }
  })
})
