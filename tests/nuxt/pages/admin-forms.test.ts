import { DOMWrapper, flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { defineEventHandler, readBody, setResponseStatus } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import axe from 'axe-core'
import { h, ref } from 'vue'
import AdminLayout from '../../../app/layouts/admin.vue'
import FormsList from '../../../app/pages/admin/forms/index.vue'
import FormBuilder from '../../../app/pages/admin/forms/[id]/index.vue'
import FormsBuilderPublish from '../../../app/components/forms/builder/FormsBuilderPublish.vue'
import { FORM_DRAFT } from '../../../app/composables/useFormDraft'
import type { Definition } from '../../../shared/forms/engine'

// The forms list and builder (ADR-0011, #173), against mocked admin routes. Made-up data only.
const FORM_ID = '00000000-0000-4000-8000-00000000f0aa'
/** A published form with no draft, so the builder must start from the live revision. */
const LIVE_ID = '00000000-0000-4000-8000-00000000f0bb'
/** A version waiting for a second approver, as a trustee who only reviews sees it (#165). */
const REVIEW_ID = '00000000-0000-4000-8000-00000000f0cc'
/** What a secretary may do on a form. */
const EDITOR_CAN = { edit: true, publish: true, approve: false }
/** A form whose version waits for a second approver, so the builder is locked. */
const PENDING_ID = '00000000-0000-4000-8000-00000000f0cd'

const blank = (): Definition => ({
  format: 1,
  pages: [{ id: 'page-1', title: 'Page 1', items: [] }],
})

let start: Definition
let created: unknown[]
let saves: { revision: number; definition: Definition }[]
let saveStatus: number
let saveRefusal: string
let listRefusal: { status: number; error: string } | null
let publishRefusal: string | null
let publishCount: (body: { revision?: number }) => void
let listForms: { canCreate: boolean; forms: unknown[] }
let approvals: unknown[]
/** How many draft saves had arrived when each sign-out post came in. */
let savesAtSignOut: number[]
let wrappers: { unmount: () => void }[] = []

beforeEach(() => {
  start = blank()
  created = []
  saves = []
  saveStatus = 200
  saveRefusal = 'changed'
  listRefusal = null
  publishRefusal = null
  publishCount = () => {}
  listForms = {
    canCreate: true,
    forms: [
      {
        id: FORM_ID,
        slug: 'sample-form',
        status: 'open',
        liveVersion: 2,
        // Three ever received, one still kept: the list shows the one (D4).
        responseCount: 3,
        kept: 1,
      },
    ],
  }
  approvals = []
  savesAtSignOut = []
})
afterEach(() => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers = []
})

registerEndpoint('/api/admin/f', {
  method: 'GET',
  handler: defineEventHandler((event) => {
    if (listRefusal) {
      setResponseStatus(event, listRefusal.status)
      return { ok: false, error: listRefusal.error }
    }
    return { ok: true, ...listForms }
  }),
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
    revision: 4,
    can: EDITOR_CAN,
  })),
})
registerEndpoint(`/api/admin/f/${LIVE_ID}`, {
  method: 'GET',
  handler: defineEventHandler(() => ({
    ok: true,
    form: { id: LIVE_ID, slug: 'sample-live', status: 'open', liveVersion: 1 },
    live: {
      id: 'version-live',
      state: 'published',
      number: 1,
      definition: start,
      settings: { purpose: 'say_hello', readers: ['central_team'], audience: 'anyone' },
      editRevision: 7,
    },
    working: null,
    revision: 7,
    can: EDITOR_CAN,
  })),
})
registerEndpoint(`/api/admin/f/${REVIEW_ID}`, {
  method: 'GET',
  handler: defineEventHandler(() => ({
    ok: true,
    form: { id: REVIEW_ID, slug: 'sample-review', status: 'open', liveVersion: 1 },
    live: null,
    working: {
      id: 'version-pending',
      state: 'pending',
      number: null,
      definition: start,
      settings: { purpose: 'say_hello', readers: ['central_team'], audience: 'anyone' },
      editRevision: 9,
    },
    revision: 9,
    can: { edit: false, publish: false, approve: true },
  })),
})
registerEndpoint(`/api/admin/f/${REVIEW_ID}/approve`, {
  method: 'POST',
  handler: defineEventHandler(async (event) => {
    approvals.push(await readBody(event))
    return { ok: true, result: 'published', number: 2 }
  }),
})
registerEndpoint(`/api/admin/f/${LIVE_ID}/draft`, {
  method: 'PUT',
  handler: defineEventHandler(async (event) => {
    const body = await readBody(event)
    saves.push(body)
    return { ok: true, revision: body.revision + 1 }
  }),
})

registerEndpoint(`/api/admin/f/${PENDING_ID}`, {
  method: 'GET',
  handler: defineEventHandler(() => ({
    ok: true,
    form: { id: PENDING_ID, slug: 'sample-pending', status: 'draft', liveVersion: null },
    live: null,
    working: {
      id: 'version-pending',
      state: 'pending',
      number: null,
      definition: start,
      settings: { purpose: 'say_hello', readers: ['central_team'], audience: 'anyone' },
      editRevision: 5,
    },
    revision: 5,
    can: EDITOR_CAN,
  })),
})

/** axe on the mounted screen, for the WCAG 2.2 AA rules a DOM without layout can check (Kit, #182). */
async function expectNoAxeViolations(element: Element) {
  const results = await axe.run(element, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    // Colour contrast needs real layout and colours, which this DOM doesn't have; the e2e scan
    // and the reviewer's check cover it.
    rules: { 'color-contrast': { enabled: false } },
  })
  expect(results.violations.map((v) => ({ rule: v.id, targets: v.nodes.length }))).toEqual([])
}
registerEndpoint(`/api/admin/f/${FORM_ID}/draft`, {
  method: 'PUT',
  handler: defineEventHandler(async (event) => {
    const body = await readBody(event)
    saves.push(body)
    if (saveStatus !== 200) {
      setResponseStatus(event, saveStatus)
      return { ok: false, error: saveRefusal }
    }
    return { ok: true, revision: body.revision + 1 }
  }),
})
registerEndpoint(`/api/admin/f/${FORM_ID}/publish`, {
  method: 'POST',
  handler: defineEventHandler(async (event) => {
    publishCount((await readBody(event)) as { revision?: number })
    if (publishRefusal) {
      setResponseStatus(event, 403)
      return { ok: false, error: publishRefusal }
    }
    return { ok: true, result: 'published', number: 1 }
  }),
})

// The admin layout's bar, for the builder mounted inside it (#208).
registerEndpoint('/api/admin/me', {
  method: 'GET',
  handler: defineEventHandler(() => ({ ok: true, name: 'Test Organiser' })),
})
registerEndpoint('/api/auth/sign-out', {
  method: 'POST',
  handler: defineEventHandler((event) => {
    savesAtSignOut.push(saves.length)
    // Refused, so the test page stays where it is rather than loading the home page.
    setResponseStatus(event, 403)
    return { ok: false, error: 'forbidden' }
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
  const named = (b: { text: () => string; attributes: (name: string) => string | undefined }) =>
    b.text() === text || b.attributes('aria-label') === text
  // The publish slide-over is teleported to the body, so its buttons are looked for there too.
  const found =
    wrapper.findAll('button').find(named) ??
    [...document.body.querySelectorAll('button')].map((b) => new DOMWrapper(b)).find(named)
  if (!found) throw new Error(`no button "${text}"`)
  return found
}
/** The publish panel, which opens in a slide-over teleported to the body. */
const publishPanel = () => new DOMWrapper(document.body).find('.forms-publish')
/** Chooses an outline row by its name, which shows its move and remove buttons. */
const pickRow = async (wrapper: Wrapper, name: string) => {
  const pick = wrapper
    .findAll('.forms-outline__pick')
    .find(
      (b: { find: (s: string) => { text: () => string } }) =>
        b.find('.forms-outline__name').text() === name,
    )
  if (!pick) throw new Error(`no row "${name}"`)
  await pick.trigger('click')
  await flushPromises()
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
    // Answers kept: the ones not yet past their deletion date, not every one ever received (D4).
    const kept = row.findAll('td').at(-1)!
    expect(kept.text()).toBe('1')
    expect(kept.classes()).toContain('admin-number')
  })

  it('offers to sign in again when the sign-in has ended, not a raw key or a retry', async () => {
    listRefusal = { status: 401, error: 'signed_out' }
    const wrapper = await mount(FormsList, '/admin/forms')
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Your sign-in has ended. Sign in again to carry on.'),
    )
    expect(wrapper.text()).not.toContain('forms.builder.refusals')
    const link = wrapper.findAll('a').find((a) => a.text() === 'Sign in again')
    expect(link?.attributes('href')).toBe('/api/auth/sign-in?next=%2Fadmin%2Fforms')
    expect(wrapper.findAll('button').some((b) => b.text() === 'Try again')).toBe(false)
  })

  it('says when signing in is unavailable, and keeps Try again', async () => {
    listRefusal = { status: 503, error: 'sign_in_unavailable' }
    const wrapper = await mount(FormsList, '/admin/forms')
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain("Signing in isn't working at the moment."),
    )
    expect(wrapper.findAll('button').some((b) => b.text() === 'Try again')).toBe(true)
    expect(wrapper.findAll('a').some((a) => a.text() === 'Sign in again')).toBe(false)
  })

  /** Opens the slide-over for a new form from the header button (E2). It is teleported. */
  async function startNew(wrapper: Wrapper) {
    expect(wrapper.find('form.forms-new').exists()).toBe(false)
    await button(wrapper, 'Start a new form').trigger('click')
    await flushPromises()
    const form = document.body.querySelector<HTMLFormElement>('form.forms-new')
    expect(form).not.toBeNull()
    return new DOMWrapper(form!)
  }

  it('asks for a purpose before starting a form', async () => {
    const wrapper = await mount(FormsList, '/admin/forms')
    const form = await startNew(wrapper)
    await form.trigger('submit')
    await flushPromises()
    expect(form.find('[role="alert"]').text()).toBe('Choose what the form is for.')
    expect(created).toEqual([])
  })

  it('shows the web address as a line until asked to change it (E5)', async () => {
    const wrapper = await mount(FormsList, '/admin/forms')
    const form = await startNew(wrapper)
    expect(form.text()).toContain("Its web address is made from what it's for.")
    expect(form.find('#forms-new-slug').exists()).toBe(false)
    const change = form.findAll('button').find((b) => b.text() === 'Change')!
    expect(change.attributes('aria-label')).toBe('Change the web address')
    await change.trigger('click')
    await flushPromises()
    expect(form.find('#forms-new-slug').exists()).toBe(true)
  })

  it('refuses an address the website uses, before sending anything', async () => {
    const wrapper = await mount(FormsList, '/admin/forms')
    const form = await startNew(wrapper)
    await form
      .findAll('button')
      .find((b) => b.text() === 'Change')!
      .trigger('click')
    await flushPromises()
    await form.find('#forms-new-slug').setValue('admin')
    await flushPromises()
    expect(form.text()).toContain('That address is used by the website.')
  })
})

describe('reviewing without editing (#165)', () => {
  it('lists the forms waiting for approval, and offers no new form', async () => {
    listForms = { canCreate: false, forms: [] }
    const wrapper = await mount(FormsList, '/admin/forms')
    expect(wrapper.text()).toContain('No forms are waiting for a second approver.')
    expect(wrapper.find('form.forms-new').exists()).toBe(false)
  })

  it('shows the pending version read only, and approves the revision it showed', async () => {
    start.pages[0]!.items.push({
      kind: 'question',
      id: 'q-sample',
      key: 'sample',
      type: 'text.short',
      label: 'A made-up question',
      dataClass: 'personal',
    })
    const wrapper = await mount(FormBuilder, `/admin/forms/${REVIEW_ID}`)
    expect(wrapper.text()).toContain('You can read this form but not change it.')
    expect(wrapper.text()).toContain('you can approve it from Publish')
    expect(wrapper.find('.forms-builder__saving').exists()).toBe(false)
    // It opens on the Preview, where every question can be reached and read (Robin, #254).
    const preview = wrapper.find('#forms-preview-heading')
    expect(preview.exists()).toBe(true)
    expect(preview.isVisible()).toBe(true)
    expect(wrapper.find('#forms-details-heading').isVisible()).toBe(false)
    const field = wrapper.find('.forms-preview__page input')
    expect(field.attributes('disabled')).toBeUndefined()
    ;(field.element as HTMLInputElement).focus()
    expect(document.activeElement).toBe(field.element)
    await button(wrapper, 'Publish').trigger('click')
    await flushPromises()
    const publish = publishPanel()
    expect(publish.text()).not.toContain('Withdraw it to make changes')
    expect(publish.text()).not.toContain('Close the form')
    await button(wrapper, 'Approve and publish').trigger('click')
    await vi.waitFor(() => expect(approvals).toEqual([{ revision: 9 }]))
    await expectNoAxeViolations(wrapper.element)
  })

  it('lets the only approver approve their own version once they tick each reason checked', async () => {
    approvals.length = 0
    const wrapper = await mountSuspended(FormsBuilderPublish, {
      props: {
        form: { id: REVIEW_ID, slug: 'sample-form', status: 'open', liveVersion: 1 },
        can: { edit: true, publish: true, approve: true },
        working: { state: 'pending', editRevision: 4 },
        approval: { reasons: ['readers', 'logic'], alone: true },
        problems: [],
        publishable: true,
        publicPage: true,
      },
      global: {
        provide: {
          [FORM_DRAFT as symbol]: { state: ref('saved'), revision: ref(4), flush: async () => {} },
        },
      },
      attachTo: document.body,
    })
    wrappers.push(wrapper)
    const publish = wrapper.find('.forms-publish')
    // The lead names the group of reasons and the tick box that follows (Robin, #380).
    expect(publish.find('fieldset legend').text()).toContain(
      "you're the only person who can approve forms",
    )
    expect(publish.text()).toContain('Who can read the answers has changed.')
    const check = () => wrapper.find('#forms-publish-alone-check')
    expect(check().attributes('aria-describedby')).toBe('forms-publish-alone-reasons')
    await expectNoAxeViolations(wrapper.element)

    // The button stays usable: without the tick it says why and moves focus to the box.
    const approveButton = () => button(wrapper, 'Approve and publish')
    expect(approveButton().attributes('disabled')).toBeUndefined()
    await approveButton().trigger('click')
    await flushPromises()
    expect(approvals).toEqual([])
    expect(publish.text()).toContain("Tick the box to say you've checked each of these")
    expect(check().attributes('aria-invalid')).toBe('true')
    expect(check().attributes('aria-describedby')).toBe(
      'forms-publish-alone-reasons forms-publish-alone-error',
    )
    expect(document.activeElement).toBe(check().element)
    await expectNoAxeViolations(wrapper.element)

    await check().trigger('click')
    await flushPromises()
    expect(publish.text()).not.toContain("Tick the box to say you've checked each of these")
    await expectNoAxeViolations(wrapper.element)
    await approveButton().trigger('click')
    await vi.waitFor(() => expect(approvals).toEqual([{ revision: 4, confirmedAlone: true }]))
  })

  it('shows no list or tick box when no reason is left', async () => {
    const wrapper = await mountSuspended(FormsBuilderPublish, {
      props: {
        form: { id: FORM_ID, slug: 'sample-form', status: 'open', liveVersion: 1 },
        can: { edit: true, publish: true, approve: true },
        working: { state: 'pending', editRevision: 4 },
        approval: { reasons: [], alone: true },
        problems: [],
        publishable: true,
        publicPage: true,
      },
      global: { provide: { [FORM_DRAFT as symbol]: { state: ref('saved'), revision: ref(4) } } },
    })
    wrappers.push(wrapper)
    expect(wrapper.find('#forms-publish-alone-reasons').exists()).toBe(false)
    expect(wrapper.find('#forms-publish-alone-check').exists()).toBe(false)
    expect(wrapper.text()).toContain('Nobody else can approve forms yet')
  })

  it('offers no approval to an editor who may not approve', async () => {
    const wrapper = await mountSuspended(FormsBuilderPublish, {
      props: {
        form: { id: FORM_ID, slug: 'sample-form', status: 'open', liveVersion: 1 },
        can: EDITOR_CAN,
        working: { state: 'pending', editRevision: 4 },
        problems: [],
        publishable: true,
        publicPage: true,
      },
      global: { provide: { [FORM_DRAFT as symbol]: { state: ref('saved'), revision: ref(4) } } },
    })
    wrappers.push(wrapper)
    const labels = wrapper.findAll('button').map((b) => b.text())
    expect(labels).toContain('Withdraw it to make changes')
    expect(labels).not.toContain('Approve and publish')
  })
})

describe('form builder', () => {
  it('opens the draft with the form words chosen', async () => {
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    expect(wrapper.find('h1').text()).toBe('/f/sample-form')
    expect(wrapper.find('#forms-details-heading').text()).toBe("The form's own words")
    // Routine saving is shown, not spoken, so it does not talk over typing (Robin, #182).
    const saving = wrapper.find('.forms-builder__saving')
    expect(saving.text()).toBe('All changes saved')
    expect(saving.attributes('aria-live')).toBe('off')
    await expectNoAxeViolations(wrapper.element)
  })

  it('leads back to the area its purpose belongs to, not the forms list (#321)', async () => {
    // The way back is the admin bar's trail, so the builder is checked inside the real layout.
    const wrapper = await mountSuspended(AdminLayout, {
      route: `/admin/forms/${FORM_ID}`,
      attachTo: document.body,
      slots: { default: () => h(FormBuilder) },
    })
    wrappers.push(wrapper)
    await flushPromises()
    await vi.waitFor(() =>
      expect(wrapper.findAll('header a').some((a) => a.attributes('href') === '/admin/hello')).toBe(
        true,
      ),
    )
    expect(wrapper.findAll('a').some((a) => a.attributes('href') === '/admin/forms')).toBe(false)
  })

  it('starts saving a published form with no draft from the live revision', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const wrapper = await mount(FormBuilder, `/admin/forms/${LIVE_ID}`)
      await wrapper.find('.forms-details input').setValue('Sample form title')
      await vi.advanceTimersByTimeAsync(1000)
      await vi.waitFor(() => expect(saves).toHaveLength(1))
      expect(saves[0]!.revision).toBe(7)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps a question’s export key once the form has been published', async () => {
    start.pages[0]!.items.push({
      kind: 'question',
      id: 'q-sample',
      key: 'sample',
      type: 'text.short',
      label: 'Sample',
      dataClass: 'personal',
    })
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const wrapper = await mount(FormBuilder, `/admin/forms/${LIVE_ID}`)
      await wrapper.find('.forms-outline__items .forms-outline__pick').trigger('click')
      await wrapper.find('.forms-details input').setValue('A reworded sample')
      expect(wrapper.find('.forms-details__key').text()).toContain('sample')
      await vi.advanceTimersByTimeAsync(1000)
      await vi.waitFor(() => expect(saves).toHaveLength(1))
      const saved = saves[0]!.definition.pages[0]!.items[0] as { key: string; label: string }
      expect(saved).toMatchObject({ key: 'sample', label: 'A reworded sample' })
    } finally {
      vi.useRealTimers()
    }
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

  it('sends a waiting change before signing out from the admin bar', async () => {
    // The real builder inside the real admin layout, so this fails if the builder stops
    // registering its flush with the layout (Kit, #249).
    const wrapper = await mountSuspended(AdminLayout, {
      route: `/admin/forms/${FORM_ID}`,
      attachTo: document.body,
      slots: { default: () => h(FormBuilder) },
    })
    wrappers.push(wrapper)
    await flushPromises()
    await vi.waitFor(() => expect(wrapper.find('.forms-details input').exists()).toBe(true))
    await wrapper.find('.forms-details input').setValue('Sample form title')
    // Still inside the quiet spell: nothing has been saved yet.
    expect(saves).toHaveLength(0)
    await wrapper.get('header form').trigger('submit')
    await vi.waitFor(() => expect(savesAtSignOut).toHaveLength(1))
    // The draft PUT arrived before the sign-out POST.
    expect(savesAtSignOut).toEqual([1])
    expect(saves[0]!.definition.presentation?.title).toBe('Sample form title')
  })

  it('undoes an edit, and says so', async () => {
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    await wrapper.find('.forms-details input').setValue('Sample form title')
    expect(wrapper.find('h1').text()).toBe('Sample form title')
    await button(wrapper, 'Undo').trigger('click')
    expect(wrapper.find('h1').text()).toBe('/f/sample-form')
    await vi.waitFor(() => expect(wrapper.find('p.sr-only[role="status"]').text()).toBe('Undone.'))
  })

  it('stops saving and says so when someone else saved first', async () => {
    saveStatus = 409
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    await wrapper.find('.forms-details input').setValue('Sample form title')
    await vi.waitFor(() => expect(saves).toHaveLength(1), { timeout: 3000 })
    // A conflict is an alert, with the way on: reload the form.
    await vi.waitFor(() =>
      expect(wrapper.find('[role="alert"]').text()).toContain('Someone else saved'),
    )
    expect(button(wrapper, 'Reload the form').exists()).toBe(true)
  })

  it('says the sign-in has ended when a save is refused as signed out, and keeps the change', async () => {
    saveStatus = 401
    saveRefusal = 'signed_out'
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    await wrapper.find('.forms-details input').setValue('Sample form title')
    await vi.waitFor(() => expect(saves).toHaveLength(1), { timeout: 3000 })
    await vi.waitFor(() =>
      expect(wrapper.find('[role="alert"]').text()).toContain('Your sign-in has ended'),
    )
    const alert = wrapper.find('[role="alert"]')
    expect(alert.text()).not.toContain('could not be saved')
    // Signing in again happens in a new tab, so the change on this page is not lost.
    const link = alert.findAll('a').find((a) => a.text().startsWith('Sign in again'))
    expect(link?.attributes('href')).toBe(
      `/api/auth/sign-in?next=${encodeURIComponent(`/admin/forms/${FORM_ID}`)}`,
    )
    expect(link?.attributes('target')).toBe('_blank')
    // Once signed in again, Try again sends the change that was kept.
    saveStatus = 200
    await button(wrapper, 'Try again').trigger('click')
    await vi.waitFor(() => expect(saves).toHaveLength(2))
    expect(saves[1]!.definition.presentation?.title).toBe('Sample form title')
    await vi.waitFor(() =>
      expect(wrapper.find('.forms-builder__saving').text()).toBe('All changes saved'),
    )
  })

  it('offers to sign in again when publishing is refused as signed out', async () => {
    publishRefusal = 'signed_out'
    const state = ref<string>('saved')
    const draft = { state, revision: ref(4), flush: async () => {} }
    const wrapper = await mountSuspended(FormsBuilderPublish, {
      props: {
        form: { id: FORM_ID, slug: 'sample-form', status: 'draft', liveVersion: null },
        can: { edit: true, publish: true, approve: false },
        working: { state: 'draft', editRevision: 4 },
        problems: [],
        publishable: true,
        publicPage: true,
      },
      global: { provide: { [FORM_DRAFT as symbol]: draft } },
    })
    wrappers.push(wrapper)
    await button(wrapper, 'Publish this version').trigger('click')
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Your sign-in has ended. Sign in again to carry on.'),
    )
    const link = wrapper.findAll('a').find((a) => a.text() === 'Sign in again')
    expect(link?.attributes('href')).toBe(
      `/api/auth/sign-in?next=${encodeURIComponent(`/admin/forms/${FORM_ID}`)}`,
    )
  })

  it('says the generic failure for a refusal code with no words', async () => {
    publishRefusal = 'made_up_code'
    const state = ref<string>('saved')
    const draft = { state, revision: ref(4), flush: async () => {} }
    const wrapper = await mountSuspended(FormsBuilderPublish, {
      props: {
        form: { id: FORM_ID, slug: 'sample-form', status: 'draft', liveVersion: null },
        can: { edit: true, publish: true, approve: false },
        working: { state: 'draft', editRevision: 4 },
        problems: [],
        publishable: true,
        publicPage: true,
      },
      global: { provide: { [FORM_DRAFT as symbol]: draft } },
    })
    wrappers.push(wrapper)
    await button(wrapper, 'Publish this version').trigger('click')
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain("That didn't work. Check your connection and try again."),
    )
    expect(wrapper.text()).not.toContain('forms.builder.refusals')
  })

  it('does not publish when the latest change could not be saved', async () => {
    let published = 0
    publishCount = () => (published += 1)
    // The button shows as ready while the page last said "saved"; the save it waits for fails.
    const state = ref<string>('saved')
    const draft = {
      state,
      revision: ref(4),
      flush: async () => {
        state.value = 'failed'
      },
    }
    const wrapper = await mountSuspended(FormsBuilderPublish, {
      props: {
        form: { id: FORM_ID, slug: 'sample-form', status: 'draft', liveVersion: null },
        can: EDITOR_CAN,
        working: { state: 'draft', editRevision: 4 },
        problems: [],
        publishable: true,
        publicPage: true,
      },
      global: { provide: { [FORM_DRAFT as symbol]: draft } },
    })
    wrappers.push(wrapper)
    await button(wrapper, 'Publish this version').trigger('click')
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Your latest change could not be saved.'),
    )
    expect(published).toBe(0)
  })

  it('publishes the revision that the last save produced', async () => {
    const sent: (number | undefined)[] = []
    publishCount = (body) => sent.push(body.revision)
    const state = ref<string>('saved')
    const revision = ref(4)
    const draft = {
      state,
      revision,
      flush: async () => {
        revision.value = 5
      },
    }
    const wrapper = await mountSuspended(FormsBuilderPublish, {
      props: {
        form: { id: FORM_ID, slug: 'sample-form', status: 'draft', liveVersion: null },
        can: EDITOR_CAN,
        working: { state: 'draft', editRevision: 4 },
        problems: [],
        publishable: true,
        publicPage: true,
      },
      global: { provide: { [FORM_DRAFT as symbol]: draft } },
    })
    wrappers.push(wrapper)
    await button(wrapper, 'Publish this version').trigger('click')
    await vi.waitFor(() => expect(sent).toEqual([5]))
  })

  it('keeps focus in the outline after removing an item, and says visibly why one cannot go', async () => {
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
        dataClass: 'personal',
        visibleWhen: { left: { answer: 'q-first' }, op: 'is', right: { value: true } },
      },
      {
        kind: 'question',
        id: 'q-third',
        key: 'third',
        type: 'text.short',
        label: 'A third made-up question',
        dataClass: 'personal',
      },
    )
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    // A row's move and remove buttons show once it is chosen.
    expect(wrapper.find('.forms-outline__items .forms-outline__tools').exists()).toBe(false)
    // The first is read by the second, so it can't go, and the outline shows why.
    await pickRow(wrapper, 'Are you 18 or over?')
    await button(wrapper, 'Remove Are you 18 or over?').trigger('click')
    expect(wrapper.find('.forms-outline').text()).toContain(
      "Are you 18 or over? can't be removed because the form's logic refers to it.",
    )
    expect(saves).toHaveLength(0)
    // Removing the second leaves focus on the row now in its place, which is now chosen.
    await pickRow(wrapper, 'A made-up follow-up')
    await button(wrapper, 'Remove A made-up follow-up').trigger('click')
    await flushPromises()
    // The element itself is checked, because the body holds the same text (Kit, #182).
    expect(document.activeElement).not.toBe(document.body)
    expect(document.activeElement?.id).toMatch(/-pick-q-third$/)
    await expectNoAxeViolations(wrapper.element)
  })

  it('keeps focus on the moved item, on its other arrow at the end of the page', async () => {
    start.pages[0]!.items.push(
      {
        kind: 'question',
        id: 'q-first',
        key: 'first',
        type: 'text.short',
        label: 'A first made-up question',
        dataClass: 'internal',
      },
      {
        kind: 'question',
        id: 'q-second',
        key: 'second',
        type: 'text.short',
        label: 'A second made-up question',
        dataClass: 'internal',
      },
    )
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    await pickRow(wrapper, 'A first made-up question')
    await button(wrapper, 'Move A first made-up question down').trigger('click')
    await flushPromises()
    // Now last on the only page, its down arrow is off, so focus is on its up arrow.
    expect(document.activeElement).not.toBe(document.body)
    expect(document.activeElement?.id).toMatch(/-up-q-first$/)
    // Back at the top, the up arrow is off, so focus is on its down arrow.
    await button(wrapper, 'Move A first made-up question up').trigger('click')
    await flushPromises()
    expect(document.activeElement?.id).toMatch(/-down-q-first$/)
  })

  it('names each settings group by its own legend', async () => {
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    // axe has no rule for a group's name, so the legends are checked directly (Kit, #182).
    const legends = () =>
      wrapper
        .findAll('.forms-settings fieldset')
        .map((set) => set.element.querySelector(':scope > legend')?.textContent?.trim())
    expect(legends()).toEqual(
      expect.arrayContaining(['Who reads the answers', 'Who can open the form', 'Languages']),
    )
    const role = wrapper
      .findAll('.forms-settings [role="radio"]')
      .find((r) => r.attributes('value') === 'role')
    await role!.trigger('click')
    await flushPromises()
    expect(legends()).toContain('Roles who can open it')
  })

  it('shows what stops publishing, by where it is', async () => {
    start.pages[0]!.items.push({
      kind: 'question',
      id: 'q-sample',
      key: 'sample',
      type: 'text.short',
      label: '',
      dataClass: 'personal',
    })
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    const item = wrapper.find('.forms-outline__items .forms-outline__pick')
    expect(item.find('.forms-outline__type').text()).toBe('Short answer')
    // A count with an icon and words, not a bare red number (Robin, #182).
    expect(item.text()).toContain('1 problem')
    await item.trigger('click')
    expect(wrapper.find('.forms-details__problems').text()).toBe('Must fix: Needs its wording.')
    expect(wrapper.find('#forms-details-heading').text()).toBe('Question: Short answer')
  })

  it('takes focus to the first thing to fix from the banner (Robin, #404)', async () => {
    start.pages[0]!.items.push({
      kind: 'question',
      id: 'q-sample',
      key: 'sample',
      type: 'text.short',
      label: '',
      dataClass: 'personal',
    })
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    await button(wrapper, 'Show me').trigger('click')
    await flushPromises()
    expect(document.activeElement?.id).toBe('forms-details-heading')
    expect(document.activeElement?.textContent?.trim()).toBe('Question: Short answer')
  })

  it('moves focus to the new row after adding to a page (Robin, #404)', async () => {
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    const addTo = wrapper.findAll('.forms-outline__add-button')[0]!
    await addTo.trigger('click')
    expect(addTo.attributes('aria-expanded')).toBe('true')
    await button(wrapper, 'Short answer').trigger('click')
    await flushPromises()
    expect(addTo.attributes('aria-expanded')).toBe('false')
    expect(document.activeElement?.id).toMatch(/-pick-/)
    expect(document.activeElement?.getAttribute('aria-current')).toBe('true')
    expect(wrapper.find('#forms-details-heading').text()).toBe('Question: Short answer')
  })

  it('offers only the sensitivity classes a question of its type may have (FE-02)', async () => {
    start.pages[0]!.items.push(
      {
        kind: 'question',
        id: 'q-long',
        key: 'long',
        type: 'text.long',
        label: 'A made-up long question',
        dataClass: 'free-text',
      },
      {
        kind: 'question',
        id: 'q-old',
        key: 'old',
        type: 'text.short',
        label: 'A made-up question saved before the floor',
        dataClass: 'internal',
      },
    )
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    const picks = wrapper.findAll('.forms-outline__items .forms-outline__pick')
    const classes = () =>
      (
        wrapper
          .findAllComponents({ name: 'USelect' })
          .find((c) =>
            (c.props('items') as { value: string }[]).some((i) => i.value === 'free-text'),
          )!
          .props('items') as { value: string }[]
      ).map((i) => i.value)
    await picks[0]!.trigger('click')
    expect(classes()).toEqual(['free-text'])
    // A class below the floor from an older draft still shows, with the problem beside it.
    await picks[1]!.trigger('click')
    expect(classes()).toEqual(['internal', 'personal', 'free-text'])
    expect(wrapper.find('.forms-details__problems').text()).toContain(
      "This kind of question can't be marked this low.",
    )
  })

  it('asks for the passkey again when publishing needs it', async () => {
    start.pages[0]!.items.push({
      kind: 'question',
      id: 'q-sample',
      key: 'sample',
      type: 'text.short',
      label: 'A made-up question',
      dataClass: 'personal',
    })
    publishRefusal = 'step_up_required'
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    await button(wrapper, 'Publish').trigger('click')
    await flushPromises()
    await button(wrapper, 'Publish this version').trigger('click')
    await vi.waitFor(() =>
      expect(publishPanel().text()).toContain("Publishing needs you to confirm it's you."),
    )
    // The re-check opens on this page (#377), so the publish panel keeps the person's place.
    expect(publishPanel().find('a[href^="/api/auth/sign-in"]').exists()).toBe(false)
    expect(
      publishPanel()
        .findAll('button')
        .some((b) => b.text() === "Confirm it's you"),
    ).toBe(true)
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
    // Removing a condition leaves focus on the one now in its place.
    await button(wrapper, 'Add a condition').trigger('click')
    await button(wrapper, 'Remove condition 1').trigger('click')
    await flushPromises()
    expect(document.activeElement).not.toBe(document.body)
    expect(document.activeElement).toBe(button(wrapper, 'Remove condition 1').element)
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

  it('names each stage and move, and every decision asks for a reason with no way to turn it off', async () => {
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    await button(wrapper, 'Stages').trigger('click')
    await flushPromises()
    await button(wrapper, 'Add stages').trigger('click')
    const section = wrapper.find('.forms-stages')
    const legends = section.findAll('legend').map((l: { text: () => string }) => l.text())
    expect(legends).toContain('Stage 2: In review')
    expect(legends).toContain('Move 2: Accept')
    expect(section.text()).not.toContain('Ask for a reason')
    // The remove button is named by what it removes, with no visible text to contradict it.
    const remove = button(wrapper, 'Remove Start review')
    expect(remove.text()).toBe('')

    // Pointing "Start review" at Accepted makes it a decision, so it asks for a reason.
    await vi.waitFor(() => expect(saves.length).toBeGreaterThan(0), { timeout: 3000 })
    const before = saves.length
    const to = section.findAll('fieldset.forms-stages__item')[4]!
    expect(to.find('legend').text()).toBe('Move 1: Start review')
    await remove.trigger('click')
    await flushPromises()
    // Focus goes to the move now in its place.
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Remove Accept')
    await vi.waitFor(() => expect(saves.length).toBeGreaterThan(before), { timeout: 3000 })
    const workflow = saves.at(-1)!.definition.workflow!
    expect(workflow.transitions.map((m) => [m.key, m.needsReason])).toEqual([
      ['approve', true],
      ['decline', true],
    ])
    await expectNoAxeViolations(wrapper.element)
  })

  it('keeps a group’s export key once the form has been published', async () => {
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
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const wrapper = await mount(FormBuilder, `/admin/forms/${LIVE_ID}`)
      await wrapper.findAll('.forms-outline__items .forms-outline__pick')[0]!.trigger('click')
      await wrapper.find('.forms-details input').setValue('Attendee')
      await vi.advanceTimersByTimeAsync(1000)
      await vi.waitFor(() => expect(saves).toHaveLength(1))
      expect(saves[0]!.definition.pages[0]!.items[0]).toMatchObject({
        key: 'people',
        label: 'Attendee',
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps focus after removing a question from a group', async () => {
    start.pages[0]!.items.push({
      kind: 'group',
      id: 'g-people',
      key: 'people',
      label: 'Person',
      items: [
        {
          kind: 'question',
          id: 'q-a',
          key: 'a',
          type: 'text.short',
          label: 'First made-up',
          dataClass: 'internal',
        },
        {
          kind: 'question',
          id: 'q-b',
          key: 'b',
          type: 'text.short',
          label: 'Second made-up',
          dataClass: 'internal',
        },
      ],
    })
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    await pickRow(wrapper, 'First made-up')
    // Moving the first to the end of the group: its down arrow is off, so focus is on its up.
    await button(wrapper, 'Move First made-up down').trigger('click')
    await flushPromises()
    expect(document.activeElement).not.toBe(document.body)
    expect(document.activeElement?.id).toMatch(/-up-q-a$/)
    // Removing it leaves focus on the question now before it. The element itself is checked,
    // because the body holds the same text (Kit, #183).
    await button(wrapper, 'Remove First made-up').trigger('click')
    await flushPromises()
    expect(document.activeElement).not.toBe(document.body)
    expect(document.activeElement?.id).toMatch(/-pick-q-b$/)
  })

  it('says visibly why a calculation can’t be removed, and keeps focus after a row goes', async () => {
    start.calculations = [
      { id: 'c-one', key: 'one', label: 'Made-up total', type: 'number', expression: { value: 1 } },
      {
        id: 'c-two',
        key: 'two',
        label: 'Made-up double',
        type: 'number',
        expression: { fn: 'add', args: [{ calculation: 'c-one' }, { calculation: 'c-one' }] },
      },
    ]
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    await pickRow(wrapper, 'Made-up total')
    await button(wrapper, 'Remove Made-up total').trigger('click')
    expect(wrapper.find('.forms-outline').text()).toContain(
      "Made-up total can't be removed because the form's logic refers to it.",
    )
    // In the second, focus stays in the formula once a row goes.
    const pick = wrapper
      .findAll('.forms-outline__pick')
      .find((b: { text: () => string }) => b.text().includes('Made-up double'))!
    await pick.trigger('click')
    await button(wrapper, 'Remove row 1').trigger('click')
    await flushPromises()
    // One row is left, which can't be removed, so focus goes to adding a row.
    expect(document.activeElement).not.toBe(document.body)
    expect(document.activeElement).toBe(button(wrapper, 'Add a row').element)
  })

  it('keeps focus on a calculation that moves or goes', async () => {
    start.calculations = [
      { id: 'c-one', key: 'one', label: 'Made-up total', type: 'number', expression: { value: 1 } },
      { id: 'c-two', key: 'two', label: 'Made-up extra', type: 'number', expression: { value: 2 } },
    ]
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    await pickRow(wrapper, 'Made-up extra')
    // Now first, its up arrow is off, so focus is on its down arrow.
    await button(wrapper, 'Move Made-up extra up').trigger('click')
    await flushPromises()
    expect(document.activeElement).not.toBe(document.body)
    expect(document.activeElement?.id).toMatch(/-down-c-two$/)
    // Removing it leaves focus on the calculation now in its place.
    await button(wrapper, 'Remove Made-up extra').trigger('click')
    await flushPromises()
    expect(document.activeElement).not.toBe(document.body)
    expect(document.activeElement?.id).toMatch(/-pick-c-one$/)
  })

  it('keeps focus on a stage that moves or goes', async () => {
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    await button(wrapper, 'Stages').trigger('click')
    await flushPromises()
    await button(wrapper, 'Add stages').trigger('click')
    await button(wrapper, 'Move Received down').trigger('click')
    await flushPromises()
    expect(document.activeElement).not.toBe(document.body)
    expect(document.activeElement?.id).toMatch(/-down-received$/)
    // Removing In review, now first, leaves focus on the stage now in its place.
    await button(wrapper, 'Remove In review').trigger('click')
    await flushPromises()
    expect(document.activeElement).not.toBe(document.body)
    expect(document.activeElement?.id).toMatch(/-remove-received$/)
  })

  it('moves and removes a page from its row, and hides the row tools while locked (#215)', async () => {
    start.pages[0]!.items.push({
      kind: 'question',
      id: 'q-sample',
      key: 'sample',
      type: 'text.short',
      label: 'A made-up question',
      dataClass: 'personal',
    })
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    const outline = () => wrapper.find('.forms-outline')
    // The page's details button is named by the page, and its title is typed in place.
    expect(outline().find('.forms-outline__pick--page').attributes('aria-label')).toBe(
      'Open the details of Page 1',
    )
    expect(outline().find('.forms-outline__page-title input').attributes('aria-label')).toBe(
      'Title of page 1',
    )
    // The only page can't be removed.
    expect(button(wrapper, 'Remove Page 1').attributes('disabled')).toBeDefined()
    await button(wrapper, 'Add a page').trigger('click')
    await flushPromises()
    expect(button(wrapper, 'Remove Page 1').attributes('disabled')).toBeUndefined()
    expect(button(wrapper, 'Remove Page 2').attributes('disabled')).toBeUndefined()
    const second = outline().findAll('.forms-outline__pick--page')[1]!.attributes('id')!
    const moved = second.slice(second.indexOf('-pick-') + '-pick-'.length)
    expect(moved).not.toBe('page-1')
    // Now first, its up arrow is off, so focus is on its down arrow.
    await button(wrapper, 'Move Page 2 up').trigger('click')
    await flushPromises()
    expect(outline().find('[role="status"]').text()).toBe('Moved Page 2.')
    expect(document.activeElement).not.toBe(document.body)
    expect(document.activeElement?.id).toMatch(new RegExp(`-down-${moved}$`))

    // While a version waits for a second approver, no row offers to move or remove anything.
    const locked = await mount(FormBuilder, `/admin/forms/${PENDING_ID}`)
    // A chosen row is where its tools would show, so one is chosen before looking (Theo, #404).
    await pickRow(locked, 'A made-up question')
    expect(
      locked.find('.forms-outline__items .forms-outline__pick[aria-current="true"]').exists(),
    ).toBe(true)
    expect(locked.find('.forms-outline__page-title input').attributes('disabled')).toBeDefined()
    const labels = locked
      .find('.forms-outline')
      .findAll('button')
      .map((b: { attributes: (name: string) => string | undefined }) => b.attributes('aria-label'))
    expect(locked.find('.forms-outline__pick--page').exists()).toBe(true)
    expect(labels.filter((l: string | undefined) => /^(Move|Remove) /.test(l ?? ''))).toEqual([])
    expect(locked.find('.forms-outline .forms-outline__tools').exists()).toBe(false)
  })

  it('renames a page in place, as one undo step shared with its details (Theo, #404)', async () => {
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    const title = wrapper.find('.forms-outline__page-title input')
    const before = (title.element as HTMLInputElement).value
    await title.setValue('Made-up')
    await title.setValue('Made-up page')
    await vi.waitFor(() => expect(saves.length).toBeGreaterThan(0), { timeout: 3000 })
    expect(saves.at(-1)!.definition.pages[0]!.title).toBe('Made-up page')
    // The page's details show the same title.
    await wrapper.find('.forms-outline__pick--page').trigger('click')
    await flushPromises()
    expect((wrapper.find('.forms-details input').element as HTMLInputElement).value).toBe(
      'Made-up page',
    )
    // The run of typing undoes as one step, back to the title it had.
    await button(wrapper, 'Undo').trigger('click')
    await flushPromises()
    expect((title.element as HTMLInputElement).value).toBe(before)
  })

  it('opens the Stages tab for a problem at a stage, from the banner (Theo, #404)', async () => {
    // The reviewer checks put their problems at the bare stage key, not at `stage:<key>`.
    start.workflow = {
      stages: [
        { key: 'received', name: 'Received', kind: 'pending' },
        {
          key: 'in_review',
          name: 'In review',
          kind: 'in_review',
          review: { mode: 'vote', reviewers: { people: ['made-up-reviewer'] } },
        },
        { key: 'accepted', name: 'Accepted', kind: 'approved' },
      ],
      transitions: [
        { key: 'start', from: 'received', to: 'in_review', label: 'Start review', who: 'staff' },
        {
          key: 'approve',
          from: 'in_review',
          to: 'accepted',
          label: 'Accept',
          who: 'staff',
          needsReason: true,
        },
      ],
    } as unknown as Definition['workflow']
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    expect(wrapper.find('.forms-builder__banner').text()).toContain(
      'Reviewers must be a role, not named people.',
    )
    await button(wrapper, 'Show me').trigger('click')
    await flushPromises()
    expect(document.activeElement?.id).toBe('forms-stages-heading')
  })

  it('shows the editing view on other tabs, not a pressed Preview (Theo, #404)', async () => {
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    await button(wrapper, 'Preview').trigger('click')
    await flushPromises()
    expect(button(wrapper, 'Preview').attributes('aria-pressed')).toBe('true')
    // Reka's tabs change on a press of the main button.
    await button(wrapper, 'Settings').trigger('mousedown', { button: 0 })
    await flushPromises()
    expect(button(wrapper, 'Settings').attributes('aria-selected')).toBe('true')
    expect(button(wrapper, 'Preview').attributes('aria-pressed')).toBe('false')
    expect(button(wrapper, 'Edit').attributes('aria-pressed')).toBe('true')
  })

  it('names the stage that moved, not the one that took its place (APP-10, #215)', async () => {
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    await button(wrapper, 'Stages').trigger('click')
    await flushPromises()
    await button(wrapper, 'Add stages').trigger('click')
    const status = () => wrapper.find('.forms-stages [role="status"]').text()
    await button(wrapper, 'Move Accepted up').trigger('click')
    await flushPromises()
    expect(status()).toBe('Moved Accepted.')
    await button(wrapper, 'Move Received down').trigger('click')
    await flushPromises()
    expect(status()).toBe('Moved Received.')
  })

  it('keeps every decision asking for a reason, whatever made it one', async () => {
    // Made before the rule: a decision with no flag, and a non-decision with one.
    start.workflow = {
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
    }
    const wrapper = await mount(FormBuilder, `/admin/forms/${FORM_ID}`)
    await button(wrapper, 'Stages').trigger('click')
    await flushPromises()
    const flags = async (after: number) => {
      await vi.waitFor(() => expect(saves.length).toBeGreaterThan(after), { timeout: 3000 })
      return saves.at(-1)!.definition.workflow!.transitions.map((m) => [m.key, m.needsReason])
    }
    // Any change tidies every move, not only the one edited.
    await button(wrapper, 'Add a stage').trigger('click')
    expect(await flags(0)).toEqual([
      ['accept', true],
      ['peek', undefined],
    ])
    // Made-up yes stops being a decision: its move no longer asks (Theo, #183).
    const kind = wrapper
      .findAllComponents({ name: 'USelect' })
      .find((c) => c.props('modelValue') === 'approved')!
    const before = saves.length
    kind.vm.$emit('update:modelValue', 'in_review')
    await flushPromises()
    expect(await flags(before)).toEqual([
      ['accept', undefined],
      ['peek', undefined],
    ])
    // So nothing is left blocking publishing that the author has no control to fix.
    expect(wrapper.find('.forms-stages').text()).not.toContain(
      'Only a move to an approved or declined stage can ask for a reason.',
    )
  })
})
