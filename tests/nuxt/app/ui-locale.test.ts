import { mountSuspended } from '@nuxt/test-utils/runtime'
import type { VueWrapper } from '@vue/test-utils'
import { createError } from '#app'
import { describe, expect, it } from 'vitest'
import App from '../../../app/app.vue'
import ErrorPage from '../../../app/error.vue'

// Nuxt UI's own words and date formats follow the site's language (#213): app.vue and error.vue
// wrap everything in UApp with the Nuxt UI locale for the site locale. That every site language
// has one is checked by the type check (app/composables/useUiLocale.ts).
// The toaster stays off until the first toast is built: otherwise every page gets an empty
// "Notifications (F8)" landmark, named in Nuxt UI's words rather than ours.
function uiApp(wrapper: Awaited<ReturnType<typeof mountSuspended>>) {
  const app = (wrapper.findAllComponents({ name: 'App' }) as VueWrapper[]).find(
    (component) => 'locale' in component.props(),
  )
  expect(app, 'UApp should wrap the page').toBeDefined()
  return app!.props() as { locale?: { code?: string }; toaster?: unknown }
}

describe('Nuxt UI locale', () => {
  it('wraps the app in UApp with the site locale and no toaster', async () => {
    const wrapper = await mountSuspended(App, { route: '/' })
    expect(uiApp(wrapper).locale?.code).toBe('en-GB')
    expect(uiApp(wrapper).toaster).toBeNull()
    wrapper.unmount()
  })

  it('wraps the error page in UApp with the site locale and no toaster', async () => {
    const wrapper = await mountSuspended(ErrorPage, {
      props: { error: createError({ statusCode: 404, statusMessage: 'Not Found' }) },
    })
    expect(uiApp(wrapper).locale?.code).toBe('en-GB')
    expect(uiApp(wrapper).toaster).toBeNull()
    wrapper.unmount()
  })
})
