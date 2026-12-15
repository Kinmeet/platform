import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { defineEventHandler, setResponseStatus } from 'h3'
import { describe, expect, it } from 'vitest'
import SayHello from '../../../app/pages/say-hello.vue'

// Say hello when its form can't be loaded (#205, #242): the danger note must still show, and the
// note on how messages are kept must not, since there is no form to keep them.
registerEndpoint('/api/f/hello', {
  method: 'GET',
  handler: defineEventHandler((event) => {
    setResponseStatus(event, 503)
    return { ok: false, error: 'unavailable' }
  }),
})

describe('say hello without its form', () => {
  it('keeps the danger note and drops how messages are kept', async () => {
    const wrapper = await mountSuspended(SayHello)
    const { t } = useNuxtApp().$i18n
    const headings = wrapper.findAll('h2').map((h) => h.text())
    expect(headings).toContain(t('hello.danger.heading'))
    expect(wrapper.text()).toContain(t('hello.danger.body'))
    expect(headings).not.toContain(t('hello.kept.heading'))
    expect(wrapper.text()).toContain(t('forms.fill.unavailable'))
    wrapper.unmount()
  })
})
