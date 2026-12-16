import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { clearNuxtData } from '#imports'
import axe from 'axe-core'
import { defineEventHandler, readBody, setResponseStatus } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Hello from '../../../app/pages/admin/hello.vue'
import Applications from '../../../app/pages/admin/applications.vue'

// The two admin areas (#321): say hello messages, and applications. Both read the same list of
// forms, and each shows only the forms whose purpose belongs to it. Made-up data only.
const HELLO = '00000000-0000-4000-8000-00000000a001'
const TRUSTEE = '00000000-0000-4000-8000-00000000a002'
const TRUSTEE_DRAFT = '00000000-0000-4000-8000-00000000a003'
const UNKNOWN = '00000000-0000-4000-8000-00000000a004'
const SECOND_HELLO = '00000000-0000-4000-8000-00000000a005'

type Row = {
  id: string
  slug: string
  status: 'draft' | 'open' | 'closed'
  liveVersion: number | null
  purpose: string | null
  kept: number
  waiting: number
  responseCount: number
}
const allForms = (): Row[] => [
  // Its address isn't `hello`, so the area must find it by purpose.
  {
    id: HELLO,
    slug: 'sample-hello',
    status: 'open',
    liveVersion: 3,
    purpose: 'say_hello',
    kept: 4,
    waiting: 4,
    responseCount: 9,
  },
  {
    id: TRUSTEE,
    slug: 'sample-trustees',
    status: 'closed',
    liveVersion: 1,
    purpose: 'trustee_application',
    kept: 2,
    waiting: 1,
    responseCount: 5,
  },
  {
    id: TRUSTEE_DRAFT,
    slug: 'sample-round-two',
    status: 'draft',
    liveVersion: null,
    purpose: 'trustee_application',
    kept: 0,
    waiting: 0,
    responseCount: 0,
  },
  {
    id: UNKNOWN,
    slug: 'sample-other',
    status: 'open',
    liveVersion: 1,
    purpose: 'sample_purpose',
    kept: 1,
    waiting: 1,
    responseCount: 1,
  },
]

let forms: Row[]
let refusal: { status: number; error: string } | null
let created: unknown[]
let wrappers: { unmount: () => void }[] = []

beforeEach(() => {
  clearNuxtData('admin:forms')
  forms = allForms()
  refusal = null
  created = []
})
afterEach(() => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers = []
})

registerEndpoint('/api/admin/f', {
  method: 'GET',
  handler: defineEventHandler((event) => {
    if (refusal) {
      setResponseStatus(event, refusal.status)
      return { ok: false, error: refusal.error }
    }
    return { ok: true, forms }
  }),
})
registerEndpoint('/api/admin/f', {
  method: 'POST',
  handler: defineEventHandler(async (event) => {
    created.push(await readBody(event))
    setResponseStatus(event, 201)
    return { ok: true, id: TRUSTEE_DRAFT }
  }),
})

async function mount(page: typeof Hello | typeof Applications, route: string) {
  const wrapper = await mountSuspended(page, { route, attachTo: document.body })
  wrappers.push(wrapper)
  await flushPromises()
  return wrapper
}
type Wrapper = Awaited<ReturnType<typeof mount>>
const hrefs = (wrapper: Wrapper) => wrapper.findAll('a').map((a) => a.attributes('href'))
const link = (wrapper: Wrapper, text: string) => wrapper.findAll('a').find((a) => a.text() === text)

async function expectNoAxeViolations(element: Element) {
  const results = await axe.run(element, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    // happy-dom has no layout, so contrast is checked in the signed-in browser scan instead.
    rules: { 'color-contrast': { enabled: false } },
  })
  expect(results.violations.map((v) => ({ rule: v.id, targets: v.nodes.length }))).toEqual([])
}

describe('say hello messages', () => {
  it('shows the say hello form, found by its purpose, with how many messages are kept', async () => {
    const wrapper = await mount(Hello, '/admin/hello')
    expect(wrapper.find('h1').text()).toBe('Say hello messages')
    const facts = wrapper.find('dl').text()
    expect(facts).toContain('Open')
    expect(facts).toContain('version 3')
    expect(facts).toContain('Messages kept')
    expect(facts).toContain('4')
    expect(link(wrapper, 'Read the messages')?.attributes('href')).toBe(
      `/admin/forms/${HELLO}/responses`,
    )
    expect(link(wrapper, 'Change the form')?.attributes('href')).toBe(`/admin/forms/${HELLO}`)
    // The way back is the dashboard's sidebar and trail, so the page has no link of its own.
    expect(link(wrapper, 'Back to admin home')).toBeUndefined()
  })

  it('names each say hello form by its address, so two never share a heading or link name', async () => {
    forms = [
      ...allForms(),
      {
        id: SECOND_HELLO,
        slug: 'sample-hello-cy',
        status: 'closed',
        liveVersion: 1,
        purpose: 'say_hello',
        kept: 0,
        waiting: 0,
        responseCount: 2,
      },
    ]
    const wrapper = await mount(Hello, '/admin/hello')
    const headings = wrapper.findAll('h2').map((h) => h.text())
    expect(headings).toEqual([
      'The say hello form at /f/sample-hello',
      'The say hello form at /f/sample-hello-cy',
    ])
    const names = wrapper
      .findAll('section a')
      .map((a) => [a.attributes('aria-label'), a.attributes('href')])
    expect(names).toEqual([
      ['Read the messages from /f/sample-hello', `/admin/forms/${HELLO}/responses`],
      ['Change the form at /f/sample-hello', `/admin/forms/${HELLO}`],
      ['Read the messages from /f/sample-hello-cy', `/admin/forms/${SECOND_HELLO}/responses`],
      ['Change the form at /f/sample-hello-cy', `/admin/forms/${SECOND_HELLO}`],
    ])
    // Each name starts with the words on screen, so speech control still finds it (WCAG 2.5.3).
    for (const a of wrapper.findAll('section a'))
      expect(a.attributes('aria-label')!.startsWith(a.text())).toBe(true)
    await expectNoAxeViolations(wrapper.element as Element)
  })

  it('leaves out every form that is not say hello', async () => {
    const wrapper = await mount(Hello, '/admin/hello')
    for (const id of [TRUSTEE, TRUSTEE_DRAFT, UNKNOWN])
      expect(hrefs(wrapper).some((href) => href?.includes(id))).toBe(false)
  })

  it('says plainly when there is no say hello form, and offers no way to make one', async () => {
    forms = allForms().filter((form) => form.purpose !== 'say_hello')
    const wrapper = await mount(Hello, '/admin/hello')
    expect(wrapper.text()).toContain("There's no say hello form.")
    expect(wrapper.find('form').exists()).toBe(false)
    expect(hrefs(wrapper)).toEqual([])
  })

  it('offers to sign in again when the sign-in has ended', async () => {
    refusal = { status: 401, error: 'signed_out' }
    const wrapper = await mount(Hello, '/admin/hello')
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Your sign-in has ended. Sign in again to carry on.'),
    )
    expect(link(wrapper, 'Sign in again')?.attributes('href')).toBe(
      '/api/auth/sign-in?next=%2Fadmin%2Fhello',
    )
  })

  it('says so when the person may not see the forms, and keeps Try again', async () => {
    refusal = { status: 403, error: 'forbidden' }
    const wrapper = await mount(Hello, '/admin/hello')
    await vi.waitFor(() => expect(wrapper.text()).toContain("Your role can't do this."))
    expect(wrapper.text()).not.toContain('Messages kept')
    expect(wrapper.findAll('button').some((b) => b.text() === 'Try again')).toBe(true)
  })

  it('has no automatically detectable WCAG 2.2 AA failures, apart from contrast', async () => {
    const wrapper = await mount(Hello, '/admin/hello')
    await expectNoAxeViolations(wrapper.element as Element)
  })
})

describe('applications', () => {
  const TRUSTEE_ROLE = '00000000-0000-4000-8000-0000000a0001'
  const TREASURER_ROLE = '00000000-0000-4000-8000-0000000a0005'
  const LEAD_ROLE = '00000000-0000-4000-8000-0000000a0004'
  const ARTIST_ROLE = '00000000-0000-4000-8000-0000000a0006'
  const OTHER_FORM = '00000000-0000-4000-8000-0000000b0009'
  const UNKNOWN_DRAFT = '00000000-0000-4000-8000-0000000b0008'
  const role = (id: string, slug: string, title: string, status = 'draft') => ({
    id,
    slug,
    status,
    title,
  })
  const form = (
    id: string,
    slug: string,
    extra: Partial<{
      status: 'draft' | 'open' | 'closed'
      liveVersion: number | null
      kept: number
      waiting: number
      newest: number | null
    }> = {},
  ) => ({
    id,
    slug,
    status: 'open' as 'draft' | 'open' | 'closed',
    liveVersion: 2 as number | null,
    kept: 0,
    waiting: 0,
    newest: null as number | null,
    ...extra,
  })
  type Overview = {
    canCreate: boolean
    canEditRoles: boolean
    rows: { form: ReturnType<typeof form>; role: ReturnType<typeof role> | null }[]
    rolesWithoutForm: (ReturnType<typeof role> & { takenBy: string | null })[]
  }
  const overview = (): Overview => ({
    canCreate: true,
    canEditRoles: true,
    rows: [
      {
        // 14 December 2026, 12:00 UTC.
        form: form(TRUSTEE, 'trustee', { kept: 7, waiting: 3, newest: 1797249600 }),
        role: role(TRUSTEE_ROLE, 'trustee', 'Trustee', 'open'),
      },
      {
        form: form(TRUSTEE_DRAFT, 'safeguarding-lead', { status: 'draft', liveVersion: null }),
        role: role(LEAD_ROLE, 'safeguarding-lead', 'Safeguarding lead'),
      },
      { form: form(UNKNOWN, 'sample-check', { kept: 2 }), role: null },
    ],
    rolesWithoutForm: [{ ...role(TREASURER_ROLE, 'treasurer', 'Treasurer'), takenBy: null }],
  })
  let data: Overview

  beforeEach(() => {
    clearNuxtData('admin:applications')
    data = overview()
  })
  registerEndpoint('/api/admin/applications', {
    method: 'GET',
    handler: defineEventHandler((event) => {
      if (refusal) {
        setResponseStatus(event, refusal.status)
        return { ok: false, error: refusal.error }
      }
      return { ok: true, ...data }
    }),
  })

  it('names each application form by its role, with its state and counts', async () => {
    const wrapper = await mount(Applications, '/admin/applications')
    expect(wrapper.find('h1').text()).toBe('Applications')
    expect(wrapper.findAll('thead th').map((th) => th.text())).toEqual([
      'Role',
      'Form',
      'Waiting for a decision',
      'Kept',
      'Actions',
    ])
    const rows = wrapper.findAll('tbody tr')
    // The unpublished form isn't a row: nobody can apply with it yet.
    expect(rows).toHaveLength(2)
    const trustee = rows[0]!.find('th').text()
    expect(trustee).toContain('Trustee')
    expect(trustee).toContain('/roles/trustee/apply')
    expect(trustee).toContain('Newest 14 December 2026')
    expect(rows[0]!.text()).toContain('Taking applications')
    expect(rows[0]!.find('.admin-applications__waiting').text()).toBe('3')
    expect(rows[0]!.findAll('td')[2]!.text()).toBe('7')
    // A form with no role is named by its address, so two never share a name.
    expect(rows[1]!.find('th').text()).toContain('Form at /f/sample-check')
    expect(rows[1]!.find('th').text()).toContain('No applications yet')
    expect(rows[1]!.findAll('td')[1]!.text()).toBe('None')
    expect(wrapper.text()).not.toContain('Founding trustee applications')
  })

  it('gives each row one way to read its applications, named by its role', async () => {
    const wrapper = await mount(Applications, '/admin/applications')
    const read = wrapper.findAll('tbody tr')[0]!.find('a')
    expect(read.text()).toBe('Read applications')
    expect(read.attributes('href')).toBe(`/admin/forms/${TRUSTEE}/responses`)
    expect(read.attributes('aria-label')).toBe('Read applications for Trustee')
    const more = wrapper.findAll('tbody tr')[0]!.find('button[aria-label="More for Trustee"]')
    expect(more.exists()).toBe(true)
  })

  it('says a form is not open while its role is not open', async () => {
    data.rows[0]!.role!.status = 'listed'
    const wrapper = await mount(Applications, '/admin/applications')
    expect(wrapper.findAll('tbody tr')[0]!.text()).toContain('Role not open')
  })

  it('offers the role and the application page in the row menu only where they apply', async () => {
    data.rows[1]!.form.liveVersion = 1
    data.rows[1]!.form.status = 'closed'
    const wrapper = await mount(Applications, '/admin/applications')
    const items = async (role: string) => {
      await wrapper.find(`button[aria-label="More for ${role}"]`).trigger('click')
      await flushPromises()
      const labels = [...document.body.querySelectorAll('[role="menuitem"]')].map((item) =>
        item.textContent?.trim(),
      )
      await wrapper.find(`button[aria-label="More for ${role}"]`).trigger('click')
      await flushPromises()
      return labels
    }
    await vi.waitFor(async () =>
      expect(await items('Trustee')).toEqual([
        'Change the questions',
        'Edit the role',
        'See the application page',
      ]),
    )
    // Closed: there is no application page to see.
    await vi.waitFor(async () =>
      expect(await items('Safeguarding lead')).toEqual(['Change the questions', 'Edit the role']),
    )
  })

  it('offers no way to edit the role to someone who may not', async () => {
    data.canEditRoles = false
    const wrapper = await mount(Applications, '/admin/applications')
    await wrapper.find('button[aria-label="More for Trustee"]').trigger('click')
    await flushPromises()
    await vi.waitFor(() =>
      expect(document.body.querySelectorAll('[role="menuitem"]').length).toBeGreaterThan(0),
    )
    expect(document.body.textContent).not.toContain('Edit the role')
  })

  it('opens the folded list by itself when nothing is taking applications', async () => {
    data.rows = data.rows.filter((row) => row.form.liveVersion === null)
    const wrapper = await mount(Applications, '/admin/applications')
    await vi.waitFor(() => expect(wrapper.text()).toContain('Nothing is taking applications yet.'))
    const toggle = wrapper.find('button[aria-controls="applications-not-yet-list"]')
    expect(toggle.attributes('aria-expanded')).toBe('true')
  })

  it('lists an unpublished form with no role by its address, and a role whose address is taken', async () => {
    data.rows.push({ form: form(UNKNOWN_DRAFT, 'sample-draft', { liveVersion: null }), role: null })
    data.rolesWithoutForm.push({
      ...role(ARTIST_ROLE, 'artist-mark', 'Sample artist'),
      takenBy: OTHER_FORM,
    })
    const wrapper = await mount(Applications, '/admin/applications')
    await wrapper.find('button[aria-controls="applications-not-yet-list"]').trigger('click')
    const items = wrapper.findAll('#applications-not-yet-list li').map((li) => li.text())
    expect(items.find((item) => item.includes('Sample artist'))).toContain(
      'Another form uses its address',
    )
    expect(link(wrapper, 'See that form')?.attributes('href')).toBe(`/admin/forms/${OTHER_FORM}`)
    expect(items.find((item) => item.includes('Form at /f/sample-draft'))).toContain(
      'Questions not published yet',
    )
    // A role whose address is taken can't be chosen for a new application form.
    expect(
      wrapper.find('button[aria-label="Start the questions for Sample artist"]').exists(),
    ).toBe(false)
  })

  it('folds away the roles nobody can apply for yet, with the way on for each', async () => {
    const wrapper = await mount(Applications, '/admin/applications')
    const toggle = wrapper.find('button[aria-controls="applications-not-yet-list"]')
    expect(toggle.text()).toBe('Not taking applications yet (2)')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    const items = wrapper.findAll('#applications-not-yet-list li').map((li) => li.text())
    expect(items[0]).toContain('Safeguarding lead')
    expect(items[0]).toContain('Questions not published yet')
    expect(items[1]).toContain('Treasurer')
    expect(items[1]).toContain('No questions yet')
    expect(link(wrapper, 'Finish the questions')?.attributes('href')).toBe(
      `/admin/forms/${TRUSTEE_DRAFT}`,
    )
    await expectNoAxeViolations(wrapper.element as Element)
  })

  it('opens applications for a role at its own address, and asks for the kind', async () => {
    const wrapper = await mount(Applications, '/admin/applications')
    const open = wrapper.findAll('button').find((b) => b.text() === 'Open applications for a role')
    await open!.trigger('click')
    await flushPromises()
    // Only one role has no form, so it is chosen already.
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain('The form will be at /roles/treasurer/apply.'),
    )
    // The kind is never chosen for the admin, even when only one is offered: it decides the
    // lawful basis, the readers, the retention and the privacy notice (P3).
    const form = document.body.querySelector('form.forms-new') as HTMLFormElement
    form.dispatchEvent(new Event('submit', { cancelable: true }))
    await flushPromises()
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain(
      'Choose the kind of application.',
    )
    expect(created).toEqual([])
  })

  it('offers no way to open applications to someone who may not start a form', async () => {
    data.canCreate = false
    const wrapper = await mount(Applications, '/admin/applications')
    expect(wrapper.text()).not.toContain('Open applications for a role')
  })

  it('tells someone who may not add roles who does', async () => {
    data = { ...overview(), rows: [], rolesWithoutForm: [], canEditRoles: false }
    const wrapper = await mount(Applications, '/admin/applications')
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Someone who manages volunteer roles adds them.'),
    )
    expect(link(wrapper, 'Go to volunteer roles')).toBeUndefined()
  })

  it('shows a designed empty state when there are no roles', async () => {
    data = { ...overview(), rows: [], rolesWithoutForm: [] }
    const wrapper = await mount(Applications, '/admin/applications')
    expect(wrapper.text()).toContain('No volunteer roles yet')
    expect(link(wrapper, 'Go to volunteer roles')?.attributes('href')).toBe('/admin/roles')
    expect(wrapper.find('table').exists()).toBe(false)
  })

  it('offers to sign in again when the sign-in has ended', async () => {
    refusal = { status: 401, error: 'signed_out' }
    const wrapper = await mount(Applications, '/admin/applications')
    await vi.waitFor(() => expect(link(wrapper, 'Sign in again')).toBeDefined())
  })

  it('has no automatically detectable WCAG 2.2 AA failures, apart from contrast', async () => {
    const wrapper = await mount(Applications, '/admin/applications')
    await expectNoAxeViolations(wrapper.element as Element)
  })
})
