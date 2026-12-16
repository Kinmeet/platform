import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { clearNuxtData } from '#imports'
import axe from 'axe-core'
import { defineEventHandler, readBody, setResponseStatus } from 'h3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Applications from '../../../app/pages/admin/applications.vue'

// The applications admin area (#321): it reads the list of forms and shows only the forms whose
// purpose is an application. Say hello has its own page and test (admin-hello.test.ts). Made-up
// data only.
const HELLO = '00000000-0000-4000-8000-00000000a001'
const TRUSTEE = '00000000-0000-4000-8000-00000000a002'
const TRUSTEE_DRAFT = '00000000-0000-4000-8000-00000000a003'
const UNKNOWN = '00000000-0000-4000-8000-00000000a004'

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

async function mount(page: typeof Applications, route: string) {
  const wrapper = await mountSuspended(page, { route, attachTo: document.body })
  wrappers.push(wrapper)
  await flushPromises()
  return wrapper
}
type Wrapper = Awaited<ReturnType<typeof mount>>
const hrefs = (wrapper: Wrapper) => wrapper.findAll('a').map((a) => a.attributes('href'))

async function expectNoAxeViolations(element: Element) {
  const results = await axe.run(element, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    // happy-dom has no layout, so contrast is checked in the signed-in browser scan instead.
    rules: { 'color-contrast': { enabled: false } },
  })
  expect(results.violations.map((v) => ({ rule: v.id, targets: v.nodes.length }))).toEqual([])
}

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
      'volunteer_application',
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
