import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { defineEventHandler, setResponseStatus } from 'h3'
import axe from 'axe-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import AdminLayout from '../../../app/layouts/admin.vue'

// The admin layout's bar (APP-06, #208), against mocked routes. Made-up data only.
let signOuts = 0
registerEndpoint('/api/admin/me', {
  method: 'GET',
  handler: defineEventHandler(() => ({
    ok: true,
    name: 'Test Organiser',
    address: 'test.organiser@example.org',
    roles: ['secretary'],
    permissions: [],
    fresh: false,
  })),
})
registerEndpoint('/api/auth/sign-out', {
  method: 'POST',
  handler: defineEventHandler((event) => {
    signOuts += 1
    // Refused, as the server does when the request is not from our own site.
    setResponseStatus(event, 403)
    return { ok: false, error: 'forbidden' }
  }),
})

let unmount: (() => void) | null = null
afterEach(() => {
  unmount?.()
  unmount = null
  signOuts = 0
})

async function mountLayout() {
  const wrapper = await mountSuspended(AdminLayout, {
    attachTo: document.body,
    slots: { default: () => h('h1', 'Sample admin page') },
  })
  unmount = () => wrapper.unmount()
  await flushPromises()
  return wrapper
}

describe('the admin layout', () => {
  it('says who is signed in and has a Sign out form that posts to sign-out', async () => {
    const wrapper = await mountLayout()
    await vi.waitFor(() => expect(wrapper.text()).toContain('Signed in as Test Organiser'))
    // The address is not shown on every screen; the name is enough to know whose session it is.
    expect(wrapper.text()).not.toContain('test.organiser@example.org')
    const form = wrapper.get('header form')
    expect(form.attributes('method')).toBe('post')
    expect(form.attributes('action')).toBe('/api/auth/sign-out')
    const submit = form.get('button')
    expect(submit.text()).toBe('Sign out')
    expect(submit.attributes('type')).toBe('submit')
    expect(wrapper.get('main#main h1').text()).toBe('Sample admin page')
    expect(wrapper.findAll('header a').map((a) => a.attributes('href'))).toEqual(['/', '/admin'])
  })

  it('says so when signing out is refused, and stays on the page', async () => {
    const wrapper = await mountLayout()
    await wrapper.get('header form').trigger('submit')
    await vi.waitFor(() => expect(signOuts).toBe(1))
    await vi.waitFor(() =>
      expect(wrapper.get('[role="alert"]').text()).toBe("Your role can't do this."),
    )
    expect(wrapper.get('header form button').text()).toBe('Sign out')
  })

  it('has no automatically detectable WCAG 2.2 AA failures, apart from contrast', async () => {
    const wrapper = await mountLayout()
    await vi.waitFor(() => expect(wrapper.text()).toContain('Signed in as Test Organiser'))
    const results = await axe.run(wrapper.element as Element, {
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      },
      // happy-dom has no layout, so contrast is checked in the signed-in browser scan instead.
      rules: { 'color-contrast': { enabled: false } },
    })
    expect(results.violations.map((v) => v.id)).toEqual([])
  })
})
