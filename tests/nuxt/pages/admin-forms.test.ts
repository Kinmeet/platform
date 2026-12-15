import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { defineEventHandler, readBody, setResponseStatus } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import FormsList from '../../../app/pages/admin/forms/index.vue'
import FormBuilder from '../../../app/pages/admin/forms/[id]/index.vue'
import type { Definition } from '../../../shared/forms/engine'

// The forms list and builder (ADR-0011, #173), against mocked admin routes. Made-up data only.
const FORM_ID = '00000000-0000-4000-8000-00000000f0aa'

const blank = (): Definition => ({
  format: 1,
  pages: [{ id: 'page-1', title: 'Page 1', items: [] }],
})

let start: Definition
let created: unknown[]
let saves: { revision: number; definition: Definition }[]
let saveStatus: number
let publishRefusal: string | null
let wrappers: { unmount: () => void }[] = []

beforeEach(() => {
  start = blank()
  created = []
  saves = []
  saveStatus = 200
  publishRefusal = null
})
afterEach(() => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers = []
})

registerEndpoint('/api/admin/f', {
  method: 'GET',
  handler: defineEventHandler(() => ({
    ok: true,
    forms: [{ id: FORM_ID, slug: 'sample-form', status: 'open', liveVersion: 2, responseCount: 3 }],
  })),
})
registerEndpoint('/api/admin/f', {
  method: 'POST',
  handler: defineEventHandler(async (event) => {
    const body = await readBody(event)
    created.push(body)
    if (body.slug === 'taken-form') {
      setResponseStatus(event, 409)
      return { ok: false, error: 'slug_taken' }
    }
    setResponseStatus(event, 201)
    return { ok: true, id: FORM_ID }
  }),
})
registerEndpoint(`/api/admin/f/${FORM_ID}`, {
  method: 'GET',
  handler: defineEventHandler(() => ({
    ok: true,
    form: { id: FORM_ID, slug: 'sample-form', status: 'draft', liveVersion: null },
    live: null,
    working: {
      id: 'version-1',
      state: 'draft',
      number: null,
      definition: start,
      settings: { purpose: 'say_hello', readers: ['central_team'], audience: 'anyone' },
      editRevision: 4,
    },
  })),
})
registerEndpoint(`/api/admin/f/${FORM_ID}/draft`, {
  method: 'PUT',
  handler: defineEventHandler(async (event) => {
    const body = await readBody(event)
    saves.push(body)
    if (saveStatus !== 200) {
      setResponseStatus(event, saveStatus)
      return { ok: false, error: 'changed' }
    }
    return { ok: true, revision: body.revision + 1 }
  }),
})
registerEndpoint(`/api/admin/f/${FORM_ID}/publish`, {
  method: 'POST',
  handler: defineEventHandler((event) => {
    if (publishRefusal) {
      setResponseStatus(event, 403)
      return { ok: false, error: publishRefusal }
    }
    return { ok: true, result: 'published', number: 1 }
  }),
})

type Wrapper = Awaited<ReturnType<typeof mountSuspended>>
async function mount(page: typeof FormsList | typeof FormBuilder, route: string) {
  const wrapper = await mountSuspended(page, { route, attachTo: document.body })
  wrappers.push(wrapper)
  await flushPromises()
  return wrapper
}
const button = (wrapper: Wrapper, text: string) => {
  const found = wrapper
    .findAll('button')
    .find(
      (b: { text: () => string; attributes: (name: string) => string | undefined }) =>
        b.text() === text || b.attributes('aria-label') === text,
    )
  if (!found) throw new Error(`no button "${text}"`)
  return found
}

describe('forms list', () => {
  it('lists the forms with their state', async () => {
    const wrapper = await mount(FormsList, '/admin/forms')
    expect(wrapper.find('h1').text()).toBe('Forms')
    const row = wrapper.find('tbody tr')
    expect(row.text()).toContain('/f/sample-form')
    expect(row.text()).toContain('Open')
    expect(row.text()).toContain('version 2')
    expect(row.find('a').attributes('href')).toBe(`/admin/forms/${FORM_ID}`)
  })

  it('asks for a purpose before starting a form', async () => {
    const wrapper = await mount(FormsList, '/admin/forms')
    await wrapper.find('form.forms-new').trigger('submit')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').text()).toBe('Choose what the form is for.')
    expect(created).toEqual([])
  })

  it('refuses an address the website uses, before sending anything', async () => {
    const wrapper = await mount(FormsList, '/admin/forms')
    await wrapper.find('input[name="slug"], input[autocomplete="off"]').setValue('admin')
    await flushPromises()
    expect(wrapper.text()).toContain('That address is used by the website.')
  })
})

describe('form builder', () => {
  it('opens the draft with the form words chosen', async () => {
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    expect(wrapper.find('h1').text()).toBe('/f/sample-form')
    expect(wrapper.find('#forms-details-heading').text()).toBe("The form's own words")
    expect(wrapper.find('[role="status"].forms-builder__saving').text()).toBe('All changes saved')
  })

  it('saves a change on its own, from the revision it started with', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
      await wrapper.find('.forms-details input').setValue('Sample form title')
      expect(wrapper.find('h1').text()).toBe('Sample form title')
      expect(wrapper.find('.forms-builder__saving').text()).toBe('Saving soon…')
      await vi.advanceTimersByTimeAsync(1000)
      await flushPromises()
      await vi.waitFor(() => expect(saves).toHaveLength(1))
      expect(saves[0]!.revision).toBe(4)
      expect(saves[0]!.definition.presentation?.title).toBe('Sample form title')
      await vi.waitFor(() =>
        expect(wrapper.find('.forms-builder__saving').text()).toBe('All changes saved'),
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('undoes an edit', async () => {
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    await wrapper.find('.forms-details input').setValue('Sample form title')
    expect(wrapper.find('h1').text()).toBe('Sample form title')
    await button(wrapper, 'Undo').trigger('click')
    expect(wrapper.find('h1').text()).toBe('/f/sample-form')
  })

  it('stops saving and says so when someone else saved first', async () => {
    saveStatus = 409
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    await wrapper.find('.forms-details input').setValue('Sample form title')
    await vi.waitFor(() => expect(saves).toHaveLength(1), { timeout: 3000 })
    await vi.waitFor(() =>
      expect(wrapper.find('.forms-builder__saving').text()).toContain('Someone else saved'),
    )
  })

  it('shows what stops publishing, by where it is', async () => {
    start.pages[0]!.items.push({
      kind: 'question',
      id: 'q-sample',
      key: 'sample',
      type: 'text.short',
      label: '',
      dataClass: 'internal',
    })
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    const item = wrapper.find('.forms-outline__items .forms-outline__pick')
    expect(item.find('.forms-outline__type').text()).toBe('Short answer')
    expect(item.text()).toContain('1')
    await item.trigger('click')
    expect(wrapper.find('.forms-details__problems').text()).toBe('Needs its wording.')
    expect(wrapper.find('#forms-details-heading').text()).toBe('Question: Short answer')
  })

  it('asks for the passkey again when publishing needs it', async () => {
    start.pages[0]!.items.push({
      kind: 'question',
      id: 'q-sample',
      key: 'sample',
      type: 'text.short',
      label: 'A made-up question',
      dataClass: 'internal',
    })
    publishRefusal = 'step_up_required'
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    await button(wrapper, 'Publish').trigger('click')
    await flushPromises()
    await button(wrapper, 'Publish this version').trigger('click')
    await vi.waitFor(() =>
      expect(wrapper.find('.forms-publish').text()).toContain(
        'Publishing needs you to confirm it is you.',
      ),
    )
    const link = wrapper.find('.forms-publish a[href^="/api/auth/sign-in"]')
    expect(link.attributes('href')).toBe(
      `/api/auth/sign-in?confirm=1&next=${encodeURIComponent(`/admin/forms/${FORM_ID}`)}`,
    )
  })

  it('shows a question only when an earlier answer fits, and says so in words', async () => {
    start.pages[0]!.items.push(
      {
        kind: 'question',
        id: 'q-first',
        key: 'first',
        type: 'yesno',
        label: 'Are you 18 or over?',
        dataClass: 'internal',
      },
      {
        kind: 'question',
        id: 'q-second',
        key: 'second',
        type: 'text.short',
        label: 'A made-up follow-up',
        dataClass: 'internal',
      },
    )
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    const picks = wrapper.findAll('.forms-outline__items .forms-outline__pick')
    await picks[1]!.trigger('click')
    expect(wrapper.find('.forms-details').text()).toContain('Always shown.')
    await button(wrapper, 'Add a condition').trigger('click')
    expect(wrapper.find('.forms-details').text()).toContain('Are you 18 or over? is Yes')
    // The first question has nothing before it to look at.
    await picks[0]!.trigger('click')
    expect(wrapper.find('.forms-details').text()).toContain(
      'There are no earlier questions to look at.',
    )
  })

  it('adds an ending a route can lead to', async () => {
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    await button(wrapper, 'Add an ending').trigger('click')
    expect(wrapper.find('#forms-details-heading').text()).toBe('Ending')
    await wrapper.find('.forms-details input').setValue('Sorry, you need to be 18')
    // Its heading is checked like any other wording, and the page can now route to it.
    await wrapper.findAll('.forms-outline__pick--page')[0]!.trigger('click')
    await button(wrapper, 'Add a route').trigger('click')
    expect(wrapper.find('.forms-route').exists()).toBe(true)
  })
  it('shows a repeating group with its questions, and the checks that suit each', async () => {
    start.pages[0]!.items.push({
      kind: 'group',
      id: 'g-people',
      key: 'people',
      label: 'Person',
      min: 1,
      items: [
        {
          kind: 'question',
          id: 'q-age',
          key: 'age',
          type: 'number',
          label: 'Age',
          dataClass: 'personal',
        },
      ],
    })
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    const inner = wrapper.find('.forms-outline__inner .forms-outline__pick')
    expect(inner.text()).toContain('Age')
    await wrapper.findAll('.forms-outline__items .forms-outline__pick')[0]!.trigger('click')
    expect(wrapper.find('#forms-details-heading').text()).toBe('Repeating group')
    expect(wrapper.find('.forms-details').text()).toContain('people')

    await inner.trigger('click')
    const checks = wrapper.find('.forms-rules').text()
    expect(checks).toContain('Lowest number')
    expect(checks).toContain('Whole numbers only')
    expect(checks).not.toContain('Fewest characters')
    await wrapper
      .find('.forms-rules input[type="checkbox"], .forms-rules button[role="checkbox"]')
      .trigger('click')
    await vi.waitFor(() => expect(saves.length).toBeGreaterThan(0), { timeout: 3000 })
    const group = saves.at(-1)!.definition.pages[0]!.items[0]
    expect(group?.kind === 'group' && group.items[0]?.validation).toEqual([{ rule: 'whole' }])
  })

  it('builds a calculation from rows', async () => {
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    await button(wrapper, 'Add a calculation').trigger('click')
    expect(wrapper.find('#forms-details-heading').text()).toBe('Calculation')
    expect(wrapper.findAll('.forms-formula li')).toHaveLength(1)
    await button(wrapper, 'Add a row').trigger('click')
    expect(wrapper.findAll('.forms-formula li')).toHaveLength(2)
    await vi.waitFor(() => expect(saves.length).toBeGreaterThan(0), { timeout: 3000 })
    expect(saves.at(-1)!.definition.calculations?.[0]?.expression).toEqual({
      fn: 'add',
      args: [{ value: 0 }, { value: 0 }],
    })
  })

  it('adds stages, where a decision asks for a reason', async () => {
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    await button(wrapper, 'Stages').trigger('click')
    await flushPromises()
    await button(wrapper, 'Add stages').trigger('click')
    const section = wrapper.find('.forms-stages')
    expect(section.text()).toContain('Answers start here.')
    expect(section.findAll('.forms-stages__item')).toHaveLength(7)
    await vi.waitFor(() => expect(saves.length).toBeGreaterThan(0), { timeout: 3000 })
    const workflow = saves.at(-1)!.definition.workflow!
    expect(workflow.stages.map((s) => s.kind)).toEqual([
      'pending',
      'in_review',
      'approved',
      'declined',
    ])
    expect(workflow.transitions.filter((m) => m.needsReason).map((m) => m.key)).toEqual([
      'approve',
      'decline',
    ])
  })
})
