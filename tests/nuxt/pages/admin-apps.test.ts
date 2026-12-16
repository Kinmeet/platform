import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { defineEventHandler, getMethod, readBody, setResponseStatus } from 'h3'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Apps from '../../../app/pages/admin/apps/index.vue'

// The apps page (#233, ADR-0016) against mocked admin routes: a list, details in a slide-over,
// and registering in another. Made-up data only; the secret is an obviously fake placeholder.
const APP = '00000000-0000-4000-8000-0000000a9901'
const NEW_APP = '00000000-0000-4000-8000-0000000a9902'
const GROUP = '00000000-0000-4000-8000-0000000a9903'
const REDIRECT = 'https://app-test.example.org/auth/callback'
const OTHER = 'https://app-test.example.org/other/callback'
const MADE_UP_SECRET = 'made-up-secret-for-a-test'

interface MockApp {
  id: string
  clientId: string
  name: string
  redirectUris: string[]
  confidential: boolean
  secretPrefix: string | null
  allowedRoles: string[]
  allowedGroups: string[]
  disabled: boolean
  createdAt: number
  updatedAt: number
}

let apps: MockApp[]
let listRefusal: { status: number; error: string } | null
// `only` refuses just that write, to test a save that half lands.
let writeRefusal: { status: number; error: string; only?: string } | null
let writes: { path: string; body: unknown }[]
let wrappers: { unmount: () => void }[] = []

function sampleApp(): MockApp {
  return {
    id: APP,
    clientId: 'kmc_sampleclientidforatest',
    name: 'Sample Mail',
    redirectUris: [REDIRECT],
    confidential: true,
    secretPrefix: 'kmcs_abcd',
    allowedRoles: [],
    allowedGroups: [],
    disabled: false,
    createdAt: 1_798_000_000,
    updatedAt: 1_798_000_000,
  }
}

beforeEach(() => {
  apps = [sampleApp()]
  listRefusal = null
  writeRefusal = null
  writes = []
})
afterEach(async () => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers = []
  await flushPromises()
})

registerEndpoint(
  '/api/admin/apps',
  defineEventHandler(async (event) => {
    if (getMethod(event) === 'GET') {
      if (listRefusal) {
        setResponseStatus(event, listRefusal.status)
        return { ok: false, error: listRefusal.error }
      }
      return { ok: true, apps, groups: [{ id: GROUP, name: 'Sample Group', kind: 'local_group' }] }
    }
    const body = (await readBody(event)) as { name: string; redirectUris: string[] }
    writes.push({ path: 'register', body })
    apps = [
      ...apps,
      {
        ...sampleApp(),
        id: NEW_APP,
        clientId: 'kmc_anothersampleclientid',
        name: body.name,
        redirectUris: body.redirectUris,
        disabled: true,
      },
    ]
    setResponseStatus(event, 201)
    return {
      ok: true,
      id: NEW_APP,
      clientId: 'kmc_anothersampleclientid',
      clientSecret: MADE_UP_SECRET,
    }
  }),
)

for (const part of ['redirects', 'access', 'switch', 'rotate', 'remove']) {
  registerEndpoint(
    `/api/admin/apps/${APP}/${part}`,
    defineEventHandler(async (event) => {
      const body: unknown = part === 'rotate' || part === 'remove' ? null : await readBody(event)
      writes.push({ path: part, body })
      if (writeRefusal && (!writeRefusal.only || writeRefusal.only === part)) {
        setResponseStatus(event, writeRefusal.status)
        return { ok: false, error: writeRefusal.error }
      }
      const app = apps.find((item) => item.id === APP)!
      if (part === 'redirects') app.redirectUris = (body as { redirectUris: string[] }).redirectUris
      if (part === 'switch') app.disabled = !(body as { on: boolean }).on
      if (part === 'access') Object.assign(app, body)
      if (part === 'remove') apps = apps.filter((item) => item.id !== APP)
      return part === 'rotate' ? { ok: true, clientSecret: MADE_UP_SECRET } : { ok: true }
    }),
  )
}
for (const id of [APP, NEW_APP]) {
  registerEndpoint(`/api/admin/apps/${id}/changes`, {
    method: 'GET',
    handler: defineEventHandler(() => ({
      ok: true,
      changes: [{ action: 'register_oidc_client', at: 1_798_000_000 }],
    })),
  })
}

async function mount() {
  const page = await mountSuspended(Apps, { route: '/admin/apps', attachTo: document.body })
  wrappers.push(page)
  await flushPromises()
  return page
}

const panel = () => document.body.querySelector<HTMLElement>('[role="dialog"]')
function button(root: ParentNode, name: string): HTMLButtonElement {
  const found = [...root.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === name || b.getAttribute('aria-label') === name,
  )
  if (!found) throw new Error(`no button "${name}"`)
  return found
}
async function openApp(page: Awaited<ReturnType<typeof mount>>) {
  await page.get('ul button').trigger('click')
  await vi.waitFor(() => expect(panel()).not.toBeNull())
  await flushPromises()
}
async function showTab(name: string) {
  const tab = [...panel()!.querySelectorAll('[role="tab"]')].find((item) =>
    item.textContent?.includes(name),
  ) as HTMLElement
  // Reka's tabs change on mousedown, not click.
  tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
  await flushPromises()
}
function checkbox(label: string): HTMLButtonElement {
  const found = [...panel()!.querySelectorAll('label')].find((l) => l.textContent?.trim() === label)
  if (!found) throw new Error(`no checkbox "${label}"`)
  return found.closest('[data-slot="root"]')!.querySelector<HTMLButtonElement>('[role="checkbox"]')!
}
// happy-dom can't submit a form from a button outside it (`form="…"`), so submit it directly.
function submitRegister() {
  panel()!
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
}
async function type(input: HTMLInputElement, value: string) {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await flushPromises()
}

describe('the apps page', () => {
  it('lists each app with who can use it and whether it is on', async () => {
    const page = await mount()
    expect(page.findAll('h1').map((h) => h.text())).toEqual(['Apps that sign in with Kinmeet'])
    const row = page.get('ul button')
    expect(row.text()).toContain('Sample Mail')
    expect(row.text()).toContain('Everyone who can sign in · 1 redirect URI')
    expect(row.text()).toContain('On')
    expect(page.text()).toContain('/.well-known/openid-configuration')
  })

  it('opens the details in a slide-over, with the client ID and recent changes', async () => {
    const page = await mount()
    await openApp(page)
    expect(panel()!.textContent).toContain('kmc_sampleclientidforatest')
    expect(panel()!.textContent).toContain('Starts kmcs_abcd…')
    expect(panel()!.textContent).toContain('Registered')
    // Never the secret itself: only its first characters are known.
    expect(panel()!.textContent).not.toContain(MADE_UP_SECRET)
  })

  it('checks a redirect URI before adding it, and saves the list', async () => {
    const page = await mount()
    await openApp(page)
    await showTab('Redirect URIs')
    const input = panel()!.querySelector<HTMLInputElement>('input[type="url"]')!
    await type(input, 'http://app-test.example.org/*')
    button(panel()!, 'Add').click()
    await flushPromises()
    expect(panel()!.textContent).toContain('Use a full https URI')

    await type(input, OTHER)
    button(panel()!, 'Add').click()
    await flushPromises()
    expect(panel()!.textContent).toContain('New')
    expect(panel()!.textContent).toContain('Unsaved changes')
    button(panel()!, 'Save changes').click()
    await vi.waitFor(() => expect(writes.map((w) => w.path)).toEqual(['redirects']))
    expect(writes[0]!.body).toEqual({ redirectUris: [REDIRECT, OTHER] })
    await vi.waitFor(() => expect(panel()!.textContent).toContain('Saved.'))
  })

  it('saves who may use an app', async () => {
    const page = await mount()
    await openApp(page)
    await showTab('Access')
    checkbox('Sample Group').click()
    await flushPromises()
    expect(panel()!.textContent).toContain('Who can use it: Sample Group')
    button(panel()!, 'Save changes').click()
    await vi.waitFor(() => expect(writes.map((w) => w.path)).toEqual(['access']))
    expect(writes[0]!.body).toEqual({ allowedRoles: [], allowedGroups: [GROUP] })
  })

  it('shows a half-finished save as it is on the server', async () => {
    writeRefusal = { status: 400, error: 'invalid_request', only: 'access' }
    const page = await mount()
    await openApp(page)
    await showTab('Redirect URIs')
    await type(panel()!.querySelector<HTMLInputElement>('input[type="url"]')!, OTHER)
    button(panel()!, 'Add').click()
    await flushPromises()
    await showTab('Access')
    checkbox('Sample Group').click()
    await flushPromises()
    button(panel()!, 'Save changes').click()
    await vi.waitFor(() => expect(writes.map((w) => w.path)).toEqual(['redirects', 'access']))
    // The redirect URIs were saved, so only the access edit is still unsaved, and Undo keeps them.
    await flushPromises()
    button(panel()!, 'Undo').click()
    await flushPromises()
    await showTab('Redirect URIs')
    expect(panel()!.textContent).toContain(OTHER)
    expect(panel()!.textContent).not.toContain('Unsaved changes')
  })

  it('switches an app off straight away', async () => {
    const page = await mount()
    await openApp(page)
    ;(panel()!.querySelector('button[role="switch"]') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(writes).toEqual([{ path: 'switch', body: { on: false } }]))
    await vi.waitFor(() => expect(panel()!.textContent).toContain('Sample Mail is off.'))
  })

  it('keeps edits and says why when the passkey check is not confirmed', async () => {
    writeRefusal = { status: 403, error: 'step_up_required' }
    const page = await mount()
    await openApp(page)
    await showTab('Redirect URIs')
    await type(panel()!.querySelector<HTMLInputElement>('input[type="url"]')!, OTHER)
    button(panel()!, 'Add').click()
    await flushPromises()
    button(panel()!, 'Save changes').click()
    await vi.waitFor(() =>
      expect(panel()!.textContent).toContain("Confirm it's you with your passkey"),
    )
    // The draft is still there to save once confirmed.
    expect(panel()!.textContent).toContain(OTHER)
    expect(panel()!.textContent).toContain('Unsaved changes')
  })

  it('registers an app switched off and shows its secret once, on its Secret tab', async () => {
    const page = await mount()
    button(page.element, 'Register an app').click()
    await vi.waitFor(() => expect(panel()).not.toBeNull())
    await flushPromises()
    const [name, uri] = [
      ...panel()!.querySelectorAll<HTMLInputElement>('input:not([type="radio"])'),
    ]
    await type(name!, 'Sample Wiki')
    await type(uri!, OTHER)
    submitRegister()
    await vi.waitFor(() => expect(writes.map((w) => w.path)).toEqual(['register']))
    expect(writes[0]!.body).toEqual({
      name: 'Sample Wiki',
      redirectUris: [OTHER],
      confidential: true,
      allowedRoles: [],
      allowedGroups: [],
    })
    await vi.waitFor(() => expect(panel()?.textContent).toContain(MADE_UP_SECRET))
    expect(panel()!.textContent).toContain('Sample Wiki is registered and switched off.')
    // The secret's warning is the first thing heard.
    expect(document.activeElement?.textContent).toContain("won't be shown again")
    const done = button(panel()!, 'Done')
    expect(done.disabled).toBe(true)
    checkbox("I've put the secret in the app").click()
    await flushPromises()
    expect(done.disabled).toBe(false)
    done.click()
    await flushPromises()
    expect(panel()!.textContent).not.toContain(MADE_UP_SECRET)
  })

  it('asks before removing an app', async () => {
    const page = await mount()
    await openApp(page)
    button(panel()!, 'Remove this app').click()
    await flushPromises()
    expect(panel()!.textContent).toContain('Remove Sample Mail for good?')
    expect(writes).toEqual([])
    button(panel()!, 'Remove it').click()
    await vi.waitFor(() => expect(page.text()).toContain('Sample Mail has been removed.'))
    expect(writes.map((w) => w.path)).toEqual(['remove'])
    // No row left to go back to, so focus goes to the way to register one.
    expect(document.activeElement?.id).toBe('apps-register')
  })

  it('gives focus back to the app’s row when the details close', async () => {
    const page = await mount()
    await openApp(page)
    ;(document.activeElement as HTMLElement).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
    await vi.waitFor(() => expect(panel()).toBeNull())
    await vi.waitFor(() => expect(document.activeElement?.id).toBe(`app-row-${APP}`))
  })

  it('asks before closing with unsaved changes, and can drop them', async () => {
    const page = await mount()
    await openApp(page)
    await showTab('Redirect URIs')
    await type(panel()!.querySelector<HTMLInputElement>('input[type="url"]')!, OTHER)
    button(panel()!, 'Add').click()
    await flushPromises()
    ;(document.activeElement as HTMLElement).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
    await flushPromises()
    expect(panel()!.textContent).toContain('Close without saving your changes?')
    expect(document.activeElement?.textContent?.trim()).toBe('Keep editing')
    button(panel()!, 'Keep editing').click()
    await flushPromises()
    expect(panel()!.textContent).toContain('Unsaved changes')
    expect(document.activeElement?.getAttribute('role')).toBe('tab')

    ;(document.activeElement as HTMLElement).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
    await flushPromises()
    button(panel()!, 'Discard changes').click()
    await vi.waitFor(() => expect(panel()).toBeNull())
    expect(writes).toEqual([])
  })

  it('says what is missing when registering, and goes to that field', async () => {
    const page = await mount()
    button(page.element, 'Register an app').click()
    await vi.waitFor(() => expect(panel()).not.toBeNull())
    await flushPromises()
    submitRegister()
    await flushPromises()
    expect(panel()!.textContent).toContain('Give the app a name.')
    expect(document.activeElement?.tagName).toBe('INPUT')
    expect(writes).toEqual([])
  })

  it('tells someone without the permission, and offers nothing to do', async () => {
    listRefusal = { status: 403, error: 'forbidden' }
    const page = await mount()
    expect(page.text()).toContain("You don't have permission to manage apps.")
    expect(page.text()).not.toContain('Register an app')
  })

  it('has no automatically detectable WCAG 2.2 AA failures, apart from contrast', async () => {
    const page = await mount()
    // happy-dom has no layout, so contrast is checked in the signed-in browser scan instead.
    const options = {
      runOnly: {
        type: 'tag' as const,
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      },
      rules: { 'color-contrast': { enabled: false } },
    }
    expect((await axe.run(page.element as Element, options)).violations.map((v) => v.id)).toEqual(
      [],
    )
    // With the details open, the page behind is hidden from assistive technology and the
    // slide-over is what is read, so that is what is checked.
    await openApp(page)
    expect((await axe.run(panel()!, options)).violations.map((v) => v.id)).toEqual([])
  })
})
