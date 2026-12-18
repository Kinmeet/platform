import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { defineEventHandler } from 'h3'
import { describe, expect, it } from 'vitest'
import RoleList from '../../../app/components/RoleList.vue'

// With no roles open, the list gives a next step rather than ending there (A22): check back, or
// say hello to help.
registerEndpoint('/api/roles', {
  method: 'GET',
  handler: defineEventHandler(() => ({ ok: true, roles: [] })),
})

describe('role list with no roles', () => {
  it('suggests checking back or saying hello, with a link to Say hello', async () => {
    const wrapper = await mountSuspended(RoleList)
    const { t } = useNuxtApp().$i18n
    const link = wrapper.find('a[href="/say-hello"]')
    expect(link.exists()).toBe(true)
    expect(link.text()).toBe(t('home.roles.none_say_hello_link'))
    expect(wrapper.text()).toBe(
      t('home.roles.none_say_hello', { link: t('home.roles.none_say_hello_link') }),
    )
    wrapper.unmount()
  })
})
