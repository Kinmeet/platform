import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { defineEventHandler, setResponseStatus } from 'h3'
import { describe, expect, it } from 'vitest'
import FormsPage from '../../../app/components/forms/FormsPage.vue'

// A form that can't take answers because it is closed or full (B31) offers somewhere else to go,
// and one that couldn't load for another reason offers to try again instead. Made-up slugs only.
registerEndpoint('/api/f/sample-closed', {
  method: 'GET',
  handler: defineEventHandler((event) => {
    setResponseStatus(event, 409)
    return { ok: false, error: 'closed' }
  }),
})
registerEndpoint('/api/f/sample-unavailable', {
  method: 'GET',
  handler: defineEventHandler((event) => {
    setResponseStatus(event, 503)
    return { ok: false, error: 'unavailable' }
  }),
})

describe('a form that is closed or full (B31)', () => {
  it('links to say hello and the roles as a next step', async () => {
    const wrapper = await mountSuspended(FormsPage, { props: { slug: 'sample-closed' } })
    const { t } = useNuxtApp().$i18n
    expect(wrapper.text()).toContain(t('forms.fill.closed'))
    const links = wrapper.findAll('.forms-next-steps a')
    expect(links.map((a) => [a.text(), a.attributes('href')])).toEqual([
      [t('forms.fill.next_steps.say_hello'), '/say-hello'],
      [t('forms.fill.next_steps.roles'), '/roles'],
    ])
    wrapper.unmount()
  })

  it('offers no next step when the form only failed to load', async () => {
    const wrapper = await mountSuspended(FormsPage, { props: { slug: 'sample-unavailable' } })
    expect(wrapper.find('.forms-next-steps').exists()).toBe(false)
    wrapper.unmount()
  })
})
