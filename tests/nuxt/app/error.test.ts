import { createError, useNuxtApp } from '#app'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { afterEach, describe, expect, it } from 'vitest'
import ErrorPage from '../../../app/error.vue'

// The error page's two kinds (#18, Kit's review of #132). The 404 is covered
// end to end; this mounts the page for any other error and checks that
// nothing from the error itself reaches the page. Made-up error text only.
const MESSAGE = 'Made-up failure message for testing'
const STACK = 'Error: made-up stack line\n    at testOnly (made-up.ts:1:1)'

let wrappers: { unmount: () => void }[] = []

afterEach(() => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers = []
})

// The copy as the app renders it (the locale files are compiled in this
// environment, so they can't be read as plain strings).
function copy(key: string): string {
  const text = useNuxtApp().$i18n.t(key)
  // A missing key comes back as itself, which would let a test pass on nothing.
  expect(text, `${key} should be in the locale file`).not.toBe(key)
  return text
}

async function mountWith(statusCode: number, route = '/') {
  const wrapper = await mountSuspended(ErrorPage, {
    route,
    props: {
      error: Object.assign(
        createError({ statusCode, statusMessage: 'Made-up status', message: MESSAGE }),
        { stack: STACK },
      ),
    },
  })
  wrappers.push(wrapper)
  return wrapper
}

describe('error page', () => {
  it('shows the failed copy for an error that is not a 404', async () => {
    const wrapper = await mountWith(500)
    expect(wrapper.find('h1').text()).toBe(copy('error_page.failed.title'))
    expect(wrapper.text()).toContain(copy('error_page.failed.body'))
    expect(wrapper.text()).not.toContain(copy('error_page.not_found.title'))
    // The test's own address is "/", so Try again links there as well as the way home.
    expect(wrapper.findAll('.error-page a[href="/"]').map((a) => a.text())).toContain(
      copy('error_page.home'),
    )
  })

  it('never shows the error message or stack', async () => {
    const wrapper = await mountWith(500)
    const html = wrapper.html()
    for (const text of [MESSAGE, 'made-up stack line', 'made-up.ts', 'Made-up status']) {
      expect(html, text).not.toContain(text)
    }
  })

  it('shows the missing page copy for a 404', async () => {
    const wrapper = await mountWith(404)
    expect(wrapper.find('h1').text()).toBe(copy('error_page.not_found.title'))
    expect(wrapper.html()).not.toContain(MESSAGE)
  })

  // "Try again in a minute" comes with a way to try again (A27): a link that loads the same page
  // afresh, so it works without JavaScript too, and leads, ahead of the way home.
  it('offers to try again when a page failed to load, first', async () => {
    const wrapper = await mountWith(500, '/roles?sample=1#made-up-part')
    const links = wrapper.findAll('.error-page__links a')
    expect(links[0]!.text()).toBe(copy('error_page.try_again'))
    // The same page and query, without the fragment, which on its own wouldn't reload.
    expect(links[0]!.attributes('href')).toBe('/roles?sample=1')
    expect(links[0]!.classes()).toContain('button--primary')
    expect(links[1]!.attributes('href')).toBe('/')
    expect(links[1]!.classes()).toContain('button--secondary')
  })

  it('never makes try again a link to another site', async () => {
    const wrapper = await mountWith(500, '//made-up.example.org/sample')
    const link = wrapper.findAll('.error-page__links a')[0]!
    expect(link.text()).toBe(copy('error_page.try_again'))
    expect(link.attributes('href')).toMatch(/^\/[^/]/)
  })

  it('has no try again on a missing page, where it would not help', async () => {
    const wrapper = await mountWith(404)
    expect(wrapper.text()).not.toContain(copy('error_page.try_again'))
  })
})
