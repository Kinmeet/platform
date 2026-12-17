import { flushPromises } from '@vue/test-utils'
import { mockNuxtImport, mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import axe from 'axe-core'
import { defineEventHandler, readBody, setResponseStatus } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SignIn from '../../../app/pages/sign-in.vue'
import Enrol from '../../../app/pages/passkey/enrol.vue'
import Confirm from '../../../app/pages/passkey/confirm.vue'
import SwitchOver from '../../../app/pages/admin/passkey.vue'

// The passkey pages (#232), against mocked routes and a mocked browser passkey manager. Made-up
// data only. The real ceremonies are tested in tests/unit/server/api/passkey.test.ts.
const browser = vi.hoisted(() => ({
  supported: true,
  refuse: null as null | { name?: string; code?: string },
}))
vi.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: () => browser.supported,
  startAuthentication: async () => {
    if (browser.refuse) throw Object.assign(new Error('made-up'), browser.refuse)
    return { id: 'made-up', type: 'public-key' }
  },
  startRegistration: async () => {
    if (browser.refuse) throw Object.assign(new Error('made-up'), browser.refuse)
    return { id: 'made-up', type: 'public-key' }
  },
}))

// Pages leave for Kinmeet mail with `navigateTo(…, { external: true })`; the calls are recorded
// and still made, so the other pages behave as they would.
const navigation = vi.hoisted(() => ({ to: [] as unknown[] }))
mockNuxtImport('navigateTo', (original) =>
  vi.fn((...args: Parameters<typeof original>) => {
    navigation.to.push(args[0])
    return original(...args)
  }),
)

let finish: { status: number; body: Record<string, unknown> }
let sentToken: unknown
let startKind: 'first' | 'recovery' | undefined
const TOKEN = 'made-up-enrolment-token-0123456789abcdef'

for (const base of ['sign-in', 'step-up', 'enrol', 'switch-over']) {
  registerEndpoint(`/api/auth/passkey/${base}/start`, {
    method: 'POST',
    handler: defineEventHandler(async (event) => {
      sentToken = (await readBody(event))?.token
      if (base === 'enrol' && finish.body.error === 'link_expired') {
        setResponseStatus(event, 410)
        return finish.body
      }
      return { ok: true, options: { challenge: 'made-up' }, kind: startKind }
    }),
  })
  registerEndpoint(`/api/auth/passkey/${base}/finish`, {
    method: 'POST',
    handler: defineEventHandler((event) => {
      setResponseStatus(event, finish.status)
      return finish.body
    }),
  })
}

let wrappers: { unmount: () => void }[] = []
beforeEach(() => {
  browser.supported = true
  browser.refuse = null
  sentToken = undefined
  startKind = undefined
  finish = { status: 200, body: { ok: true, next: '/admin', notice: null } }
  navigation.to = []
})
afterEach(() => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers = []
  window.location.hash = ''
})

async function mount(component: Parameters<typeof mountSuspended>[0], route = '/') {
  const page = await mountSuspended(component, { route, attachTo: document.body })
  wrappers.push(page)
  await flushPromises()
  return page
}

async function a11y(element: Element) {
  const results = await axe.run(element, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    rules: { 'color-contrast': { enabled: false } },
  })
  return results.violations.map((v) => v.id)
}

const alertText = (page: Awaited<ReturnType<typeof mount>>) => page.get('[role="alert"]').text()

/** Clicks the page's button, then waits for the announcement (the passkey library loads lazily). */
async function press(page: Awaited<ReturnType<typeof mount>>) {
  const before = alertText(page)
  await page.get('button').trigger('click')
  await vi.waitFor(async () => {
    await flushPromises()
    const now = alertText(page)
    if (now === before || now === '') throw new Error('nothing announced yet')
  })
}

/** Waits for focus to land on `selector`, as a keyboard user would find it. */
async function expectFocusOn(page: Awaited<ReturnType<typeof mount>>, selector: string) {
  const target = page.get(selector).element
  await vi.waitFor(() => expect(document.activeElement).toBe(target))
}

describe('the sign-in page', () => {
  it('offers a passkey first and Kinmeet mail until the switch-over', async () => {
    const page = await mount(SignIn, '/sign-in?next=/admin/forms')
    expect(page.text()).toContain('Sign in with your passkey')
    // A link, not a form: form-action 'self' blocks a form whose redirect
    // leaves this origin, and this one redirects to Kinmeet mail (#360).
    expect(page.find('form[action^="/api/auth/sign-in"]').exists()).toBe(false)
    expect(page.get('a[href^="/api/auth/sign-in"]').attributes('href')).toBe(
      '/api/auth/sign-in?next=%2Fadmin%2Fforms',
    )
    expect(await a11y(page.element as Element)).toEqual([])
  })

  it('announces a refusal in words', async () => {
    finish = { status: 403, body: { ok: false, error: 'cannot_sign_in' } }
    const page = await mount(SignIn, '/sign-in')
    await press(page)
    expect(alertText(page)).toContain("can't sign in at the moment")
  })

  it('says when the browser cannot use passkeys, or the person cancelled', async () => {
    browser.supported = false
    const page = await mount(SignIn, '/sign-in')
    await press(page)
    expect(alertText(page)).toContain("can't use passkeys")
    browser.supported = true
    browser.refuse = { name: 'AbortError' }
    await press(page)
    expect(alertText(page)).toContain('cancelled')
  })

  // The browser says `NotAllowedError` both when the person cancels and when this device has no
  // Kinmeet passkey, so the words cover both, point to the other ways in, and aren't an error.
  it('says what to do when no passkey came back, as a nudge rather than an error', async () => {
    browser.refuse = { name: 'NotAllowedError' }
    const page = await mount(SignIn, '/sign-in')
    await press(page)
    expect(alertText(page)).toBe(
      "We didn't get a passkey. If you cancelled, try again. If this device has no Kinmeet passkey, use the device you set it up on, or another way to sign in below.",
    )
    const alert = page.get('[role="alert"] [data-slot="root"]')
    expect(alert.classes().join(' ')).toContain('warning')
    expect(alert.classes().join(' ')).not.toContain('error')
    // The other ways in are still there below.
    expect(page.text()).toContain('Email me a link')
    expect(page.find('a[href^="/api/auth/sign-in"]').exists()).toBe(true)
    await expectFocusOn(page, '#passkey-button')
    expect(await a11y(page.element as Element)).toEqual([])
  })

  it('tells the person once when a recovery link replaced their passkeys', async () => {
    finish = { status: 200, body: { ok: true, next: '/admin', notice: 'recovered' } }
    const page = await mount(SignIn, '/sign-in')
    await press(page)
    expect(alertText(page)).toContain('replaced using a recovery link')
    expect(page.get('a[href="/admin"]').text()).toBe('Continue')
    // The button pressed is gone, so focus moves to the next step.
    await expectFocusOn(page, 'a[href="/admin"]')
  })

  it('puts focus back on the passkey button after a refusal', async () => {
    finish = { status: 403, body: { ok: false, error: 'cannot_sign_in' } }
    const page = await mount(SignIn, '/sign-in')
    await press(page)
    await expectFocusOn(page, '#passkey-button')
  })
})

describe('the enrolment page', () => {
  it('reads the token from after the #, takes it out of the address, and posts it', async () => {
    finish = { status: 200, body: { ok: true, kind: 'first' } }
    const page = await mount(Enrol, `/passkey/enrol#${TOKEN}`)
    expect(window.location.hash).toBe('')
    await press(page)
    expect(sentToken).toBe(TOKEN)
    expect(alertText(page)).toContain('Your passkey is ready')
    expect(page.get('a[href="/sign-in"]').text()).toBe('Go to sign in')
    await expectFocusOn(page, 'a[href="/sign-in"]')
    expect(await a11y(page.element as Element)).toEqual([])
  })

  it('says plainly who to ask when the link has expired or been used', async () => {
    finish = { status: 410, body: { ok: false, error: 'link_expired' } }
    const page = await mount(Enrol, `/passkey/enrol#token=${TOKEN}`)
    await press(page)
    expect(alertText(page)).toBe(
      'This link has expired or has already been used. Ask the person who gave it to you, or the secretary, for a new one.',
    )
    expect(page.find('button').exists()).toBe(false)
    // With no button left, focus moves to the message.
    await expectFocusOn(page, '[role="alert"]')
    expect(await a11y(page.element as Element)).toEqual([])
  })

  it('asks for the whole link when there is no token', async () => {
    const page = await mount(Enrol, '/passkey/enrol')
    expect(alertText(page)).toContain('needs the whole link')
    expect(page.find('button').exists()).toBe(false)
  })

  it('says a recovery signed them out everywhere', async () => {
    finish = { status: 200, body: { ok: true, kind: 'recovery' } }
    startKind = 'recovery'
    const page = await mount(Enrol, `/passkey/enrol#${TOKEN}`)
    await press(page)
    expect(alertText(page)).toContain('signed out everywhere')
  })

  it('warns that old passkeys stop working only once the link is known to be a recovery link', async () => {
    browser.refuse = { name: 'NotAllowedError' }
    startKind = 'recovery'
    // A different link from the other tests, so the page reads a new address.
    const page = await mount(Enrol, `/passkey/enrol#${TOKEN}-recovery`)
    expect(page.text()).not.toContain('stops your old passkeys working')
    await press(page)
    expect(alertText(page)).toContain('cancelled')
    expect(page.text()).toContain('stops your old passkeys working')
  })

  it('never warns about old passkeys on a first-enrolment link', async () => {
    finish = { status: 200, body: { ok: true, kind: 'first' } }
    startKind = 'first'
    const page = await mount(Enrol, `/passkey/enrol#${TOKEN}-first`)
    expect(page.text()).not.toContain('stops your old passkeys working')
    await press(page)
    expect(alertText(page)).toContain('Your passkey is ready')
    expect(page.text()).not.toContain('stops your old passkeys working')
    expect(page.text()).not.toContain('signed out everywhere')
  })
})

describe('the passkey confirm page', () => {
  it('announces a passkey that is not theirs', async () => {
    finish = { status: 400, body: { ok: false, error: 'passkey_refused' } }
    const page = await mount(Confirm, '/passkey/confirm?next=/admin/forms')
    expect(page.get('a[href="/admin/forms"]').text()).toBe('Go back without confirming')
    await press(page)
    expect(alertText(page)).toContain("That passkey doesn't work here")
    expect(await a11y(page.element as Element)).toEqual([])
  })

  it('moves focus to signing in again when the session has ended', async () => {
    finish = { status: 401, body: { ok: false, error: 'signed_out' } }
    const page = await mount(Confirm, '/passkey/confirm?next=/admin/forms')
    await press(page)
    expect(alertText(page)).toBe("You've been signed out. Sign in again.")
    expect(page.find('#passkey-button').exists()).toBe(false)
    // Signing in again comes back here, built from the already-checked admin address (the router
    // writes the query plainly); the server checks `next` again.
    await expectFocusOn(page, 'a[href="/sign-in?next=/admin/forms"]')
  })

  it('points to the device with the passkey when none came back, with no other way to offer', async () => {
    browser.refuse = { name: 'NotAllowedError' }
    const page = await mount(Confirm, '/passkey/confirm?next=/admin/forms')
    await press(page)
    expect(alertText(page)).toBe(
      "We didn't get a passkey. If you cancelled, try again. If this device has no Kinmeet passkey, use the device you set it up on.",
    )
    expect(page.get('[role="alert"] [data-slot="root"]').classes().join(' ')).toContain('warning')
  })

  it('never offers to go back anywhere but an admin page', async () => {
    const page = await mount(Confirm, '/passkey/confirm?next=https://example.com')
    expect(page.find('a[href="https://example.com"]').exists()).toBe(false)
    expect(page.find('a[href="/admin"]').exists()).toBe(true)
  })

  it('never sends signing in again anywhere but an admin page', async () => {
    finish = { status: 401, body: { ok: false, error: 'signed_out' } }
    const page = await mount(Confirm, '/passkey/confirm?next=https://example.com')
    await press(page)
    expect(page.get('#passkey-next').attributes('href')).toBe('/sign-in?next=/admin')
  })
})

describe('setting up a passkey from Kinmeet mail', () => {
  it('moves focus to the message once the passkey is set up and the button has gone', async () => {
    finish = { status: 200, body: { ok: true } }
    const page = await mount(SwitchOver, '/admin/passkey')
    await press(page)
    expect(alertText(page)).toContain('Next time, sign in with your passkey')
    expect(page.find('#passkey-button').exists()).toBe(false)
    await expectFocusOn(page, '[role="alert"]')
  })

  it('goes straight to Kinmeet mail to confirm when the mail sign-in is not fresh', async () => {
    const page = await mount(SwitchOver, '/admin/passkey')
    registerEndpoint('/api/auth/passkey/switch-over/start', {
      method: 'POST',
      handler: defineEventHandler((event) => {
        setResponseStatus(event, 403)
        return { ok: false, error: 'not_fresh', confirm: '/api/auth/sign-in?confirm=1' }
      }),
    })
    await page.get('button').trigger('click')
    await vi.waitFor(async () => {
      await flushPromises()
      expect(navigation.to).toContain('/api/auth/sign-in?confirm=1&next=%2Fadmin%2Fpasskey')
    })
    // Not an error to read: nothing is announced, and the button stays busy
    // without taking focus while the page leaves.
    expect(alertText(page)).toBe('')
    expect(page.get('#passkey-button').attributes('disabled')).toBeDefined()
    expect(document.activeElement?.id).not.toBe('passkey-button')
  })

  it('says how to add an account when there is none, with a link for someone who can', async () => {
    const page = await mount(SwitchOver, '/admin/passkey')
    registerEndpoint('/api/auth/passkey/switch-over/start', {
      method: 'POST',
      handler: defineEventHandler((event) => {
        setResponseStatus(event, 403)
        return { ok: false, error: 'not_matched', add_people: '/admin/people/new' }
      }),
    })
    await press(page)
    expect(alertText(page)).toContain("There's no account here for your Kinmeet address yet")
    expect(page.get('[role="alert"] a').attributes('href')).toBe('/admin/people/new')
    await expectFocusOn(page, '#passkey-button')
    expect(await a11y(page.element as Element)).toEqual([])
  })

  it('offers no link to someone who cannot add people', async () => {
    const page = await mount(SwitchOver, '/admin/passkey')
    registerEndpoint('/api/auth/passkey/switch-over/start', {
      method: 'POST',
      handler: defineEventHandler((event) => {
        setResponseStatus(event, 403)
        return { ok: false, error: 'not_matched' }
      }),
    })
    await press(page)
    expect(alertText(page)).toContain("There's no account here for your Kinmeet address yet")
    expect(page.find('[role="alert"] a').exists()).toBe(false)
  })
})
