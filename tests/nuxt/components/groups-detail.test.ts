import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { defineEventHandler, setResponseStatus } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import Detail from '../../../app/components/admin/groups/Detail.vue'
import PasskeyCheck from '../../../app/components/admin/PasskeyCheck.vue'

// A change on the groups page that needs a fresh passkey asks for it in the page's modal and then
// runs once more (#389, Theo on #409), rather than stopping at the refusal. Made-up data only.
vi.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: () => true,
  startAuthentication: async () => ({ id: 'made-up', type: 'public-key' }),
}))

const GROUP = '00000000-0000-4000-8000-0000000d0002'
const TEAM = '00000000-0000-4000-8000-0000000d0001'
let confirmed = false
let removals = 0

registerEndpoint(`/api/admin/groups/${GROUP}`, {
  method: 'GET',
  handler: defineEventHandler(() => ({
    ok: true,
    group: { id: GROUP, kind: 'local_group', slug: 'sample', name: 'Sample Group' },
    roles: ['central_team'],
    approvalRequired: false,
    parents: confirmed ? [] : [{ id: TEAM, kind: 'team', name: 'Sample Volunteers' }],
    subgroups: [],
    members: [],
  })),
})
registerEndpoint(`/api/admin/groups/${GROUP}/parents/${TEAM}/remove`, {
  method: 'POST',
  handler: defineEventHandler((event) => {
    removals += 1
    if (confirmed) return { ok: true }
    setResponseStatus(event, 403)
    return { ok: false, error: 'step_up_required', confirm: '/api/auth/sign-in?confirm=1' }
  }),
})
registerEndpoint('/api/admin/groups', {
  method: 'GET',
  handler: defineEventHandler(() => ({ ok: true, groups: [] })),
})
registerEndpoint('/api/auth/passkey/step-up/start', {
  method: 'POST',
  handler: defineEventHandler(() => ({ ok: true, options: { challenge: 'made-up' } })),
})
registerEndpoint('/api/auth/passkey/step-up/finish', {
  method: 'POST',
  handler: defineEventHandler(() => {
    confirmed = true
    return { ok: true, next: '/admin/groups' }
  }),
})

let unmount: (() => void) | null = null
beforeEach(() => {
  confirmed = false
  removals = 0
})
afterEach(() => {
  unmount?.()
  unmount = null
})

const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]')

describe('the groups page and the passkey re-check', () => {
  it('opens the modal when taking a group out of a team needs it, then takes it out', async () => {
    const Host = defineComponent({
      render: () =>
        h('div', [h(Detail, { id: GROUP, groups: [], canManage: true }), h(PasskeyCheck)]),
    })
    const wrapper = await mountSuspended(Host, {
      route: `/admin/groups/${GROUP}`,
      attachTo: document.body,
    })
    unmount = () => wrapper.unmount()
    await vi.waitFor(() =>
      expect(
        document.body.querySelector('[aria-label="Take it out of Sample Volunteers"]'),
      ).not.toBeNull(),
    )
    document.body
      .querySelector<HTMLButtonElement>('[aria-label="Take it out of Sample Volunteers"]')!
      .click()
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    expect(removals).toBe(1)

    const confirm = [...dialog()!.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Confirm with your passkey'),
    )!
    confirm.click()
    await flushPromises()
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(
        'Sample Group is no longer inside Sample Volunteers.',
      ),
    )
    // Tried once more after the re-check, and only once.
    expect(removals).toBe(2)
  })
})
