import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { defineEventHandler, setResponseStatus } from 'h3'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import App from '../../../app/app.vue'
import PasskeyCheck from '../../../app/components/admin/PasskeyCheck.vue'
import PasskeyCheckButton from '../../../app/components/admin/PasskeyCheckButton.vue'
import { askForPasskey, withPasskeyCheck } from '../../../app/composables/usePasskeyCheck'
import { refusalOf } from '../../../app/composables/useFormDraft'

// The passkey re-check as a modal on the page that needs it (#377), against mocked routes and a
// mocked browser passkey manager. Made-up data only. The ceremony itself is tested in
// tests/unit/server/api/passkey.test.ts and the page in tests/nuxt/pages/passkey.test.ts.
const browser = vi.hoisted(() => ({ refuse: null as null | { name?: string } }))
vi.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: () => true,
  startAuthentication: async () => {
    if (browser.refuse) throw Object.assign(new Error('made-up'), browser.refuse)
    return { id: 'made-up', type: 'public-key' }
  },
}))

/** How the made-up action answers: refused until the passkey is confirmed (or always). */
let confirmed = false
let alwaysRefuse = false
let actions = 0
let stepUpStart: { status: number; body: Record<string, unknown> }
let finishes = 0

registerEndpoint('/api/admin/me', {
  method: 'GET',
  handler: defineEventHandler(() => ({ ok: true, name: 'Test Organiser', permissions: [] })),
})
registerEndpoint('/api/admin/made-up-action', {
  method: 'POST',
  handler: defineEventHandler((event) => {
    actions += 1
    if (confirmed && !alwaysRefuse) return { ok: true }
    setResponseStatus(event, 403)
    return { ok: false, error: 'step_up_required', confirm: '/api/auth/sign-in?confirm=1' }
  }),
})
registerEndpoint('/api/admin/safeguarding', {
  method: 'GET',
  handler: defineEventHandler((event) => {
    if (confirmed) return { ok: true, items: [] }
    setResponseStatus(event, 403)
    return { ok: false, error: 'step_up_required', confirm: '/api/auth/sign-in?confirm=1' }
  }),
})
registerEndpoint('/api/auth/passkey/step-up/start', {
  method: 'POST',
  handler: defineEventHandler((event) => {
    setResponseStatus(event, stepUpStart.status)
    return stepUpStart.body
  }),
})
registerEndpoint('/api/auth/passkey/step-up/finish', {
  method: 'POST',
  handler: defineEventHandler(() => {
    finishes += 1
    confirmed = true
    return { ok: true, next: '/admin/people/new' }
  }),
})

/** A stand-in admin page with one action that needs the re-check. */
const PageWithAction = defineComponent({
  setup() {
    const said = ref('')
    const busy = ref(false)
    async function act() {
      // Disabled while it runs, as the real pages do, which sends focus to the body.
      busy.value = true
      try {
        await withPasskeyCheck(() => {
          // A browser moves focus off a button once it is disabled; happy-dom doesn't, so do
          // it here, as the request starts.
          ;(document.activeElement as HTMLElement | null)?.blur()
          return $fetch('/api/admin/made-up-action', { method: 'POST', retry: 0 })
        })
        said.value = 'Done.'
      } catch (error) {
        said.value = `Refused: ${refusalOf(error)}`
      } finally {
        busy.value = false
      }
    }
    return () => [
      h('h1', 'Sample admin page'),
      h('button', { id: 'act', disabled: busy.value, onClick: act }, 'Do the made-up thing'),
      h('button', { id: 'leave', onClick: () => navigateTo('/admin/people') }, 'Leave'),
      h('p', { id: 'said' }, said.value),
    ]
  },
})

let unmount: (() => void) | null = null
beforeEach(() => {
  confirmed = false
  alwaysRefuse = false
  actions = 0
  finishes = 0
  browser.refuse = null
  stepUpStart = { status: 200, body: { ok: true, options: { challenge: 'made-up' } } }
})
afterEach(() => {
  unmount?.()
  unmount = null
})

/** The modal as app.vue mounts it, beside a page. */
async function mountLayout(page: ReturnType<typeof defineComponent> = PageWithAction) {
  const Host = defineComponent({ render: () => h('div', [h(page), h(PasskeyCheck)]) })
  const wrapper = await mountSuspended(Host, {
    route: '/admin/people/new',
    attachTo: document.body,
  })
  unmount = () => wrapper.unmount()
  await flushPromises()
  return wrapper
}

const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]')
const said = () => document.getElementById('said')?.textContent

function buttonIn(root: HTMLElement, name: string): HTMLButtonElement {
  const found = [...root.querySelectorAll('button')].find((b) => b.textContent?.includes(name))
  if (!found) throw new Error(`no button "${name}"`)
  return found
}

describe('the passkey re-check modal', () => {
  it('opens on the page when an action needs it, then does the action once confirmed', async () => {
    await mountLayout()
    document.getElementById('act')!.click()
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    expect(dialog()!.textContent).toContain("Confirm it's you")
    expect(dialog()!.textContent).toContain("You'll stay on this page.")
    expect(actions).toBe(1)

    buttonIn(dialog()!, 'Confirm with your passkey').click()
    await vi.waitFor(() => expect(said()).toBe('Done.'))
    expect(finishes).toBe(1)
    // Tried once more after the re-check, and only once.
    expect(actions).toBe(2)
    await vi.waitFor(() => expect(dialog()).toBeNull())
  })

  it('leaves the refusal on the page when the modal is closed without confirming', async () => {
    await mountLayout()
    document.getElementById('act')!.click()
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    dialog()!
      .querySelector<HTMLButtonElement>('button[aria-label="Close without confirming"]')!
      .click()
    await vi.waitFor(() => expect(said()).toBe('Refused: step_up_required'))
    expect(actions).toBe(1)
    expect(finishes).toBe(0)
  })

  it('says what went wrong in the modal, and the person can try again', async () => {
    await mountLayout()
    browser.refuse = { name: 'NotAllowedError' }
    document.getElementById('act')!.click()
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    buttonIn(dialog()!, 'Confirm with your passkey').click()
    await vi.waitFor(() =>
      // The browser says the same when the person cancels and when the device has no passkey.
      expect(dialog()!.querySelector('[role="alert"]')!.textContent).toContain(
        "We didn't get a passkey. If you cancelled, try again.",
      ),
    )
    // Focus is not lost while the button was busy: it is back on the way on.
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(buttonIn(dialog()!, 'Confirm with your passkey')),
    )
    browser.refuse = null
    buttonIn(dialog()!, 'Confirm with your passkey').click()
    await vi.waitFor(() => expect(said()).toBe('Done.'))
  })

  it('offers Kinmeet mail to someone who signed in through it, coming back to this page', async () => {
    stepUpStart = { status: 403, body: { ok: false, error: 'not_a_passkey_session' } }
    await mountLayout()
    document.getElementById('act')!.click()
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    buttonIn(dialog()!, 'Confirm with your passkey').click()
    await vi.waitFor(() => expect(dialog()!.textContent).toContain('through Kinmeet mail'))
    const link = dialog()!.querySelector<HTMLAnchorElement>('a[href^="/api/auth/sign-in"]')!
    expect(link.getAttribute('href')).toBe(
      `/api/auth/sign-in?confirm=1&next=${encodeURIComponent('/admin/people/new')}`,
    )
    expect(link.textContent).toContain('Confirm with Kinmeet mail')
    // Focus moves to the new way on, not left on the button that went.
    await vi.waitFor(() => expect(document.activeElement).toBe(link))
  })

  it('has no automatically detectable WCAG 2.2 AA failures when open, apart from contrast', async () => {
    await mountLayout()
    document.getElementById('act')!.click()
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    const results = await axe.run(dialog()!, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      // happy-dom has no layout, so contrast is checked in the signed-in browser scan instead.
      rules: { 'color-contrast': { enabled: false } },
    })
    expect(results.violations.map((v) => v.id)).toEqual([])
  })

  it('tries the action at most once more: a second refusal is said, not asked again', async () => {
    alwaysRefuse = true
    await mountLayout()
    document.getElementById('act')!.click()
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    buttonIn(dialog()!, 'Confirm with your passkey').click()
    await vi.waitFor(() => expect(said()).toBe('Refused: step_up_required'))
    expect(actions).toBe(2)
    expect(finishes).toBe(1)
    await vi.waitFor(() => expect(dialog()).toBeNull())
    await flushPromises()
    expect(dialog()).toBeNull()
  })

  it('gives focus back to what had it once closed', async () => {
    await mountLayout()
    const act = document.getElementById('act')!
    act.focus()
    act.click()
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    dialog()!
      .querySelector<HTMLButtonElement>('button[aria-label="Close without confirming"]')!
      .click()
    await vi.waitFor(() => expect(dialog()).toBeNull())
    await vi.waitFor(() => expect(document.activeElement).toBe(act))
  })

  it('gives focus back to the pressed button once its action has finished after confirming', async () => {
    await mountLayout()
    const act = document.getElementById('act') as HTMLButtonElement
    act.focus()
    act.click()
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    expect(act.disabled).toBe(true)
    buttonIn(dialog()!, 'Confirm with your passkey').click()
    await vi.waitFor(() => expect(said()).toBe('Done.'))
    await vi.waitFor(() => expect(dialog()).toBeNull())
    await vi.waitFor(() => expect(document.activeElement).toBe(act))
  })

  it('answers no when the person moves to another page, so nothing happens there', async () => {
    await mountLayout()
    document.getElementById('act')!.click()
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    document.getElementById('leave')!.click()
    await vi.waitFor(() => expect(said()).toBe('Refused: step_up_required'))
    await vi.waitFor(() => expect(dialog()).toBeNull())
    expect(actions).toBe(1)
    expect(finishes).toBe(0)
  })

  it('gives every ask made while it is open the same answer', async () => {
    await mountLayout()
    const first = askForPasskey()
    const second = askForPasskey()
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    buttonIn(dialog()!, 'Confirm with your passkey').click()
    await expect(first).resolves.toBe(true)
    await expect(second).resolves.toBe(true)
    expect(finishes).toBe(1)
  })

  it("opens from a refusal's button, then says it's confirmed and moves focus there", async () => {
    const PageWithButton = defineComponent({ render: () => h(PasskeyCheckButton) })
    await mountLayout(PageWithButton)
    const open = buttonIn(document.body, "Confirm it's you")
    open.focus()
    open.click()
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    buttonIn(dialog()!, 'Confirm with your passkey').click()
    const status = () => document.body.querySelector<HTMLElement>('p[role="status"]')
    await vi.waitFor(() => expect(status()?.textContent).toContain("Thanks, that's confirmed."))
    await vi.waitFor(() => expect(dialog()).toBeNull())
    await vi.waitFor(() => expect(document.activeElement).toBe(status()))
  })

  it('is on every page through app.vue, even one without the admin layout', async () => {
    // The safeguarding page has no admin layout (Theo).
    const wrapper = await mountSuspended(App, {
      route: '/admin/safeguarding',
      attachTo: document.body,
    })
    unmount = () => wrapper.unmount()
    await flushPromises()
    await vi.waitFor(() => buttonIn(document.body, "Confirm it's you"))
    buttonIn(document.body, "Confirm it's you").click()
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    // Once confirmed, the list loads in place of the refusal, and focus goes to its summary heading.
    buttonIn(dialog()!, 'Confirm with your passkey').click()
    const heading = () => document.getElementById('safeguarding-summary')
    await vi.waitFor(() => expect(heading()).not.toBeNull())
    await vi.waitFor(() => expect(dialog()).toBeNull())
    await vi.waitFor(() => expect(document.activeElement).toBe(heading()))
  })

  it('refuses as before when no modal is mounted', async () => {
    const run = vi.fn(() => $fetch('/api/admin/made-up-action', { method: 'POST', retry: 0 }))
    await expect(withPasskeyCheck(run)).rejects.toMatchObject({ statusCode: 403 })
    expect(run).toHaveBeenCalledTimes(1)
  })
})
