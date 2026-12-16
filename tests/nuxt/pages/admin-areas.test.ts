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
  it('lists one row per application form, by role, with its state and count', async () => {
    const wrapper = await mount(Applications, '/admin/applications')
    expect(wrapper.find('h1').text()).toBe('Applications')
    const rows = wrapper.findAll('tbody tr')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.find('th').text()).toContain('Founding trustee applications')
    expect(rows[0]!.find('th').text()).toContain('/f/sample-trustees')
    expect(rows[0]!.text()).toContain('Closed')
    // Waiting for a decision, then kept.
    expect(rows[0]!.findAll('td')[1]!.text()).toBe('1')
    expect(rows[0]!.findAll('td')[2]!.text()).toBe('2')
    expect(wrapper.findAll('thead th').map((th) => th.text())).toEqual([
      'Role',
      'State',
      'Waiting for a decision',
      'Applications kept',
      'Read or change',
    ])
    expect(rows[1]!.text()).toContain('Not published')
    const links = rows[0]!.findAll('a')
    expect(links.map((a) => [a.text(), a.attributes('href')])).toEqual([
      ['Read applications', `/admin/forms/${TRUSTEE}/responses`],
      ['Change the questions', `/admin/forms/${TRUSTEE}`],
    ])
    // Each link is described by its row's role.
    for (const a of links) expect(a.attributes('aria-describedby')).toBe(`role-${TRUSTEE}`)
  })

  it('leaves out say hello and any form whose purpose has no area', async () => {
    const wrapper = await mount(Applications, '/admin/applications')
    for (const id of [HELLO, UNKNOWN])
      expect(hrefs(wrapper).some((href) => href?.includes(id))).toBe(false)
  })

  it('says so when no role has an application form', async () => {
    forms = allForms().filter((form) => form.purpose !== 'trustee_application')
    const wrapper = await mount(Applications, '/admin/applications')
    expect(wrapper.text()).toContain('No role has an application form yet.')
    expect(wrapper.find('table').exists()).toBe(false)
  })

  it('opens applications for another role, offering only application purposes', async () => {
    const wrapper = await mount(Applications, '/admin/applications')
    expect(wrapper.text()).toContain('Open applications for another role')
    expect(wrapper.text()).toContain('Which role?')
    const select = wrapper.findComponent({ name: 'USelect' })
    expect((select.props('items') as { value: string }[]).map((item) => item.value)).toEqual([
      'trustee_application',
    ])
    select.vm.$emit('update:modelValue', 'trustee_application')
    await wrapper.find('input[autocomplete="off"]').setValue('sample-round-three')
    await wrapper.find('form.forms-new').trigger('submit')
    await flushPromises()
    expect(created).toEqual([
      {
        slug: 'sample-round-three',
        settings: {
          purpose: 'trustee_application',
          readers: ['secretary', 'safeguarding_lead', 'chair'],
          audience: 'anyone',
        },
      },
    ])
  })

  it('asks for a role before sending anything', async () => {
    const wrapper = await mount(Applications, '/admin/applications')
    await wrapper.find('form.forms-new').trigger('submit')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').text()).toBe('Choose the role.')
    expect(created).toEqual([])
  })

  it('has no automatically detectable WCAG 2.2 AA failures, apart from contrast', async () => {
    const wrapper = await mount(Applications, '/admin/applications')
    await expectNoAxeViolations(wrapper.element as Element)
  })
})
