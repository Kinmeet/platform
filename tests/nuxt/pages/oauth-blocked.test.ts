import { mountSuspended } from '@nuxt/test-utils/runtime'
import { afterEach, describe, expect, it } from 'vitest'
import Blocked from '../../../app/pages/oauth/blocked.vue'

// Where a sign-in to a registered app stops (#233). A passing outage on our side is not the
// person's account or the app, so it doesn't say they can't sign in to the app.
let wrappers: { unmount: () => void }[] = []
afterEach(() => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers = []
})

async function mount(route: string) {
  const page = await mountSuspended(Blocked, { route })
  wrappers.push(page)
  return page
}

describe('the page where a sign-in to an app stops', () => {
  it('says signing in to apps isn’t working just now when it is our outage', async () => {
    const page = await mount('/oauth/blocked?reason=unavailable')
    expect(page.get('h1').text()).toBe("Signing in to apps isn't working just now")
    expect(page.text()).not.toContain("You can't sign in to this app")
    expect(page.text()).toContain('Try again in a few minutes.')
  })

  it('still says the person can’t sign in to the app for every other reason', async () => {
    for (const reason of ['client_not_allowed', 'account_disabled', 'not-a-reason']) {
      const page = await mount(`/oauth/blocked?reason=${reason}`)
      expect(page.get('h1').text()).toBe("You can't sign in to this app")
    }
  })
})
