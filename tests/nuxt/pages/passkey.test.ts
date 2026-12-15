import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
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

let finish: { status: number; body: Record<string, unknown> }
let sentToken: unknown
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
      return { ok: true, options: { challenge: 'made-up' } }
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
  finish = { status: 200, body: { ok: true, next: '/admin', notice: null } }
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

describe('the sign-in page', () => {
  it('offers a passkey first and Kinmeet mail until the switch-over', async () => {
    const page = await mount(SignIn, '/sign-in?next=/admin/forms')
    expect(page.text()).toContain('Sign in with your passkey')
    const form = page.get('form[action="/api/auth/sign-in"]')
    expect(form.get('input[name="next"]').attributes('value')).toBe('/admin/forms')
    expect(await a11y(page.element as Element)).toEqual([])
  })

  it('announces a refusal in words', async () => {
    finish = { status: 403, body: { ok: false, error: 'cannot_sign_in' } }
    const page = await mount(SignIn, '/sign-in')
    await press(page)
    expect(alertText(page)).toContain('cannot sign in at the moment')
  })

  it('says when the browser cannot use passkeys, or the person cancelled', async () => {
    browser.supported = false
    const page = await mount(SignIn, '/sign-in')
    await press(page)
    expect(alertText(page)).toContain('cannot use passkeys')
    browser.supported = true
    browser.refuse = { name: 'NotAllowedError' }
    await press(page)
    expect(alertText(page)).toContain('cancelled')
  })

  it('tells the person once when a recovery link replaced their passkeys', async () => {
    finish = { status: 200, body: { ok: true, next: '/admin', notice: 'recovered' } }
    const page = await mount(SignIn, '/sign-in')
    await press(page)
    expect(alertText(page)).toContain('replaced using a recovery link')
    expect(page.get('a[href="/admin"]').text()).toBe('Continue')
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
    expect(await a11y(page.element as Element)).toEqual([])
  })

  it('asks for the whole link when there is no token', async () => {
    const page = await mount(Enrol, '/passkey/enrol')
    expect(alertText(page)).toContain('needs the whole link')
    expect(page.find('button').exists()).toBe(false)
  })

  it('says a recovery signed them out everywhere', async () => {
    finish = { status: 200, body: { ok: true, kind: 'recovery' } }
    const page = await mount(Enrol, `/passkey/enrol#${TOKEN}`)
    await press(page)
    expect(alertText(page)).toContain('signed out everywhere')
  })
})

describe('the passkey confirm page', () => {
  it('announces a passkey that is not theirs', async () => {
    finish = { status: 400, body: { ok: false, error: 'passkey_refused' } }
    const page = await mount(Confirm, '/passkey/confirm?next=/admin/forms')
    expect(page.get('a[href="/admin/forms"]').text()).toBe('Go back without confirming')
    await press(page)
    expect(alertText(page)).toContain('That passkey does not work here')
    expect(await a11y(page.element as Element)).toEqual([])
  })

  it('never offers to go back anywhere but an admin page', async () => {
    const page = await mount(Confirm, '/passkey/confirm?next=https://example.com')
    expect(page.find('a[href="https://example.com"]').exists()).toBe(false)
    expect(page.find('a[href="/admin"]').exists()).toBe(true)
  })
})

describe('setting up a passkey from Kinmeet mail', () => {
  it('links to confirm with mail first when the mail sign-in is not fresh', async () => {
    finish = { status: 200, body: { ok: true } }
    const page = await mount(SwitchOver, '/admin/passkey')
    registerEndpoint('/api/auth/passkey/switch-over/start', {
      method: 'POST',
      handler: defineEventHandler((event) => {
        setResponseStatus(event, 403)
        return { ok: false, error: 'not_fresh', confirm: '/api/auth/sign-in?confirm=1' }
      }),
    })
    await press(page)
    expect(alertText(page)).toContain('confirm it is you with Kinmeet mail first')
    expect(page.get('[role="alert"] a').attributes('href')).toBe(
      '/api/auth/sign-in?confirm=1&next=%2Fadmin%2Fpasskey',
    )
    expect(await a11y(page.element as Element)).toEqual([])
  })
})
