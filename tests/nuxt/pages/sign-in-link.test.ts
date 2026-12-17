import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import axe from 'axe-core'
import { defineEventHandler, readBody, setResponseStatus } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SignInLink from '../../../app/pages/sign-in-link.vue'
import SignInEmailLink from '../../../app/components/SignInEmailLink.vue'
import { EMAIL_LINK_MINUTES } from '../../../shared/identity/email-links'

// The email-link pages (#232), against mocked routes. Made-up data only. The real routes are
// tested in tests/unit/server/api/email-link.test.ts.
const TOKEN = 'made-up-email-link-token-0123456789abcdef'

let answer: { status: number; body: Record<string, unknown> }
let signInCalls: unknown[] = []
let requestCalls: unknown[] = []

registerEndpoint('/api/auth/email-link/sign-in', {
  method: 'POST',
  handler: defineEventHandler(async (event) => {
    signInCalls.push((await readBody(event))?.token)
    setResponseStatus(event, answer.status)
    return answer.body
  }),
})
registerEndpoint('/api/auth/email-link/request', {
  method: 'POST',
  handler: defineEventHandler(async (event) => {
    requestCalls.push((await readBody(event))?.address)
    setResponseStatus(event, answer.status)
    return answer.body
  }),
})

let wrappers: { unmount: () => void }[] = []
beforeEach(() => {
  signInCalls = []
  requestCalls = []
  answer = { status: 200, body: { ok: true, next: '/admin' } }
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

async function expectFocusOn(page: Awaited<ReturnType<typeof mount>>, selector: string) {
  const target = page.get(selector).element
  await vi.waitFor(() => expect(document.activeElement).toBe(target))
}

describe('the page an email link lands on', () => {
  it('uses nothing on opening, takes the token out of the address, and sends it once on Sign in', async () => {
    const page = await mount(SignInLink, `/sign-in-link#${TOKEN}`)
    // A link preview that opens the page sends nothing.
    expect(signInCalls).toEqual([])
    expect(window.location.hash).toBe('')
    expect(window.location.href).not.toContain(TOKEN)
    expect(page.get('#sign-in-link-button').text()).toBe('Sign in')
    expect(await a11y(page.element as Element)).toEqual([])

    await page.get('#sign-in-link-button').trigger('click')
    await vi.waitFor(() => expect(signInCalls).toEqual([TOKEN]))
  })

  it('says plainly what to do when the link has expired or been used', async () => {
    answer = { status: 410, body: { ok: false, error: 'link_expired' } }
    const page = await mount(SignInLink, `/sign-in-link#token=${TOKEN}`)
    await page.get('#sign-in-link-button').trigger('click')
    await vi.waitFor(async () => {
      await flushPromises()
      expect(page.get('[role="alert"]').text()).toBe(
        'This link has expired or has already been used. Ask for a new one on the sign-in page.',
      )
    })
    expect(page.find('#sign-in-link-button').exists()).toBe(false)
    expect(page.get('#sign-in-link-again').text()).toBe('Ask for a new link')
    expect(page.get('#sign-in-link-again').attributes('href')).toBe('/sign-in')
    // The intro says to press the button, so it goes with the button.
    expect(page.text()).not.toContain('Press the button to finish signing in')
    await expectFocusOn(page, '#sign-in-link-announcement')
    expect(signInCalls).toEqual([TOKEN])
    expect(await a11y(page.element as Element)).toEqual([])
  })

  it('says how long the link works, from the setting, while the button is there', async () => {
    const page = await mount(SignInLink, `/sign-in-link#${TOKEN}`)
    expect(page.text()).toContain(
      `Press the button to finish signing in. The link works once, for ${EMAIL_LINK_MINUTES} minutes.`,
    )
  })

  it('asks for the whole link when there is no token, without sending anything', async () => {
    const page = await mount(SignInLink, '/sign-in-link')
    expect(page.get('[role="alert"]').text()).toContain('needs the whole link')
    expect(page.find('#sign-in-link-button').exists()).toBe(false)
    expect(page.get('#sign-in-link-again').text()).toBe('Ask for a new link')
    expect(page.get('#sign-in-link-again').attributes('href')).toBe('/sign-in')
    expect(page.text()).not.toContain('Press the button to finish signing in')
    // On opening, focus is left alone so the skip link stays first (the alert region speaks).
    expect(document.activeElement).not.toBe(page.get('#sign-in-link-announcement').element)
    expect(signInCalls).toEqual([])
  })
})

describe('asking for an email link on the sign-in page', () => {
  async function ask(address: string) {
    const page = await mount(SignInEmailLink)
    await page.get('#email-link-address').setValue(address)
    await page.get('form').trigger('submit')
    await vi.waitFor(async () => {
      await flushPromises()
      if (page.get('#email-link-announcement').text() === '') throw new Error('nothing yet')
    })
    return page
  }

  it('says the same thing whoever asks, and moves focus to it', async () => {
    answer = { status: 200, body: { ok: true } }
    const page = await ask(' test.helper@example.com ')
    expect(requestCalls).toEqual(['test.helper@example.com'])
    expect(page.get('#email-link-announcement').text()).toContain(
      `If that address can sign in here, we've sent it a link. It works once, for ${EMAIL_LINK_MINUTES} minutes.`,
    )
    await expectFocusOn(page, '#email-link-announcement')
    expect(await a11y(page.element as Element)).toEqual([])
  })

  const WHOLE_ADDRESS = 'Enter your whole email address, like name@example.com.'

  /** Submits what was typed, when the page should catch it on the field without sending. */
  async function askOnField(address: string) {
    const page = await mount(SignInEmailLink)
    await page.get('#email-link-address').setValue(address)
    await page.get('form').trigger('submit')
    await vi.waitFor(async () => {
      await flushPromises()
      if (!page.text().includes(WHOLE_ADDRESS)) throw new Error('nothing on the field yet')
    })
    return page
  }

  async function expectProblemOnField(page: Awaited<ReturnType<typeof mount>>) {
    const input = page.get('#email-link-address')
    expect(input.attributes('aria-invalid')).toBe('true')
    // The problem is the field's own description, so it is read with the field.
    const described = (input.attributes('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
    const words = described.map((id) => document.getElementById(id)?.textContent ?? '').join(' ')
    expect(words).toContain(WHOLE_ADDRESS)
    // Not shown under the button: the status region says it again, for screen readers only.
    const region = page.get('#email-link-announcement')
    expect(region.text()).toBe(WHOLE_ADDRESS)
    expect(region.find('[data-slot="root"]').exists()).toBe(false)
    expect(region.get('p').classes()).toContain('sr-only')
    await expectFocusOn(page, '#email-link-address')
    expect(await a11y(page.element as Element)).toEqual([])
  }

  for (const [what, typed] of [
    ['an address without an @', 'test.helper'],
    ['an @ with nothing before it', '@example.com'],
    ['an @ with nothing after it', 'test.helper@'],
    ['two @s', 'test@helper@example.com'],
    ['an empty box', '   '],
  ] as const) {
    it(`asks for a whole address on the field, without sending, for ${what}`, async () => {
      const page = await askOnField(typed)
      expect(requestCalls).toEqual([])
      expect(page.text()).not.toContain("we've sent it a link")
      await expectProblemOnField(page)
    })
  }

  // Sent with Enter, focus is already on the field, so moving it there says nothing new: the
  // status region must carry the problem, and again on a second try with the same problem.
  it('announces the problem when sent from the focused field, every time', async () => {
    const page = await mount(SignInEmailLink)
    const input = page.get('#email-link-address')
    await input.setValue('test.helper')
    ;(input.element as HTMLInputElement).focus()
    const region = page.get('#email-link-announcement')
    const heard: string[] = []
    new MutationObserver(() => heard.push(region.text())).observe(region.element, {
      childList: true,
      subtree: true,
      characterData: true,
    })
    for (let attempt = 0; attempt < 2; attempt++) {
      await page.get('form').trigger('submit')
      await vi.waitFor(async () => {
        await flushPromises()
        expect(region.text()).toBe(WHOLE_ADDRESS)
      })
    }
    expect(document.activeElement).toBe(input.element)
    // Emptied and filled again, so the second try is announced too.
    expect(heard.filter((text) => text === WHOLE_ADDRESS).length).toBeGreaterThanOrEqual(2)
    expect(requestCalls).toEqual([])
  })

  it('clears the problem on the field once the person types again', async () => {
    const page = await askOnField('test.helper')
    await page.get('#email-link-address').setValue('test.helper@example.com')
    await flushPromises()
    expect(page.text()).not.toContain(WHOLE_ADDRESS)
    expect(page.get('#email-link-address').attributes('aria-invalid')).not.toBe('true')
    expect(page.get('#email-link-announcement').text()).toBe('')
  })

  it('shows the server refusing the body on the field too', async () => {
    answer = { status: 400, body: { ok: false, error: 'bad_request' } }
    const page = await askOnField('test.helper@example.com')
    expect(requestCalls).toEqual(['test.helper@example.com'])
    await expectProblemOnField(page)
  })

  it('asks the person to wait when there have been too many attempts', async () => {
    answer = { status: 429, body: { ok: false, error: 'rate_limited' } }
    const page = await ask('test.helper@example.com')
    expect(page.get('#email-link-announcement').text()).toContain('too many attempts')
  })
})
