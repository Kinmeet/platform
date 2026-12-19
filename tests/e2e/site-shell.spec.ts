import { expect, test, type Locator, type Page } from '@playwright/test'
import en from '../../i18n/locales/en-GB.json' with { type: 'json' }
import { publicRoutes } from '../../shared/routes'
import { SOURCE_CODE_URL } from '../../shared/site-nav'
import { groupFormPath } from './group-form'
import { waitForApp } from './helpers'

/** Page titles that already name the site, so they are shown without " – Kinmeet" (A19). */
const selfNamedTitles = [en.home.title, en.about.page_title]

// The shell every page uses (#11). Runs on every public route so a new page
// can't drop the skip link, landmarks or title pattern.
for (const route of publicRoutes) {
  test.describe(`${route.path} shell`, () => {
    // The apply flow's focused layout has no footer, to keep the form clear (W6). The sign-in
    // layout has no site header: its panel carries the wordmark as the way home (#364).
    test(`has ${route.signIn ? 'no' : 'one'} header, one main landmark, and ${route.focused ? 'no' : 'one'} footer`, async ({
      page,
    }) => {
      await page.goto(route.path)
      await expect(page.getByRole('banner')).toHaveCount(route.signIn ? 0 : 1)
      await expect(page.getByRole('main')).toHaveCount(1)
      await expect(page.getByRole('contentinfo')).toHaveCount(route.focused ? 0 : 1)
    })

    test('has a skip link that is the first thing to focus', async ({ page }) => {
      await page.goto(route.path)
      await page.keyboard.press('Tab')
      const skip = page.getByRole('link', { name: 'Skip to main content' })
      await expect(skip).toBeFocused()
      await expect(skip).toBeInViewport()
      await page.keyboard.press('Enter')
      await expect(page.getByRole('main')).toBeFocused()
    })

    // WCAG 1.4.10 reflow: nothing scrolls sideways at 320px. axe and the
    // 412px mobile project don't catch this (Robin, #146).
    test('fits a 320px screen without scrolling sideways', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 })
      await page.goto(route.path)
      const { scrollWidth, clientWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }))
      expect(scrollWidth).toBeLessThanOrEqual(clientWidth)
    })

    // The site's name goes after the page's title, and never twice: a page whose own title names
    // the site, like the home page's, keeps it as it is (A19). Every other title keeps the pattern
    // exactly.
    test('names the site once, at the end of the title', async ({ page }) => {
      await page.goto(route.path)
      const title = await page.title()
      if (selfNamedTitles.includes(title)) return
      expect(title).toMatch(/^.+ – Kinmeet$/)
      expect(title.match(/Kinmeet/g)).toHaveLength(1)
    })

    // A link shared in chat shows the page's title and description (A2), and the tab its icon (A1).
    test('has the icon, theme colour and Open Graph tags', async ({ page }) => {
      await page.goto(route.path)
      const head = page.locator('head')
      await expect(head.locator('link[rel="icon"]')).toHaveAttribute('href', '/favicon.svg')
      await expect(head.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#f7f3e8')
      await expect(head.locator('meta[property="og:site_name"]')).toHaveAttribute(
        'content',
        'Kinmeet',
      )
      await expect(head.locator('meta[property="og:type"]')).toHaveAttribute('content', 'website')
      await expect(head.locator('meta[property="og:locale"]')).toHaveAttribute('content', 'en_GB')
      const ogTitle = head.locator('meta[property="og:title"]')
      const description = head.locator('meta[name="description"]')
      const ogDescription = head.locator('meta[property="og:description"]')
      // The sign-in pages are for volunteers, not for sharing: they set a title only. Every
      // other page sets its title and description with usePageHead, so one that forgets fails.
      if (route.signIn) {
        await expect(ogTitle).toHaveCount(0)
        await expect(description).toHaveCount(0)
        await expect(ogDescription).toHaveCount(0)
        return
      }
      const title = (await page.title()).replace(/ – Kinmeet$/, '')
      await expect(ogTitle).toHaveCount(1)
      await expect(ogTitle).toHaveAttribute('content', title)
      await expect(description).toHaveCount(1)
      const words = await description.getAttribute('content')
      expect(words, 'no empty description').toBeTruthy()
      await expect(ogDescription).toHaveCount(1)
      await expect(ogDescription).toHaveAttribute('content', words!)
    })

    test('has no links in the header or footer to missing pages', async ({ page, request }) => {
      await page.goto(route.path)
      const hrefs = await page
        .locator('header a[href], footer a[href]')
        .evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).href))
      expect(hrefs.length).toBeGreaterThan(0)
      // The only link off the site is the source code (#260); it isn't fetched, so the tests make
      // no request to another site. Every other link must be ours, and must be there.
      const origin = new URL(page.url()).origin
      expect(hrefs.filter((href) => new URL(href).origin !== origin)).toEqual(
        route.focused ? [] : [SOURCE_CODE_URL],
      )
      for (const href of new Set(hrefs.filter((href) => new URL(href).origin === origin))) {
        const response = await request.get(href)
        expect(response.status(), href).toBe(200)
        // A link to a section must land on it (Robin, #68).
        const url = new URL(href)
        if (url.hash) {
          await page.goto(url.pathname)
          await expect(page.locator(url.hash), href).toHaveCount(1)
        }
      }
    })
  })
}

// The redesigned footer (option C): the main links in their own nav, with the chevron left out of
// each link's name.
test('the footer keeps its main links in a named nav', async ({ page }) => {
  await page.goto('/')
  // Named for what it holds (A23), not "Footer", which a screen reader already says.
  const nav = page
    .getByRole('contentinfo')
    .getByRole('navigation', { name: 'More from Kinmeet', exact: true })
  await expect(nav.getByRole('link', { name: 'Roles', exact: true })).toHaveAttribute(
    'href',
    '/roles',
  )
  await expect(nav.getByRole('link', { name: 'Say hello', exact: true })).toHaveAttribute(
    'href',
    '/say-hello',
  )
})

test('the footer has a way in for volunteers (#398)', async ({ page }) => {
  await page.goto('/')
  await expect(
    page.getByRole('contentinfo').getByRole('link', { name: 'Volunteer sign-in', exact: true }),
  ).toHaveAttribute('href', '/sign-in')
})

// The link leaves the site, so it says so: an icon to see, and words a screen reader reads (A26).
// The sign-in layout's footer links there too, the same way.
test('the footer links to the source code (AGPL section 13), and says it leaves the site', async ({
  page,
}) => {
  for (const [path, name] of [
    ['/', 'Source code (opens another website)'],
    ['/sign-in', "the website's source code (opens another website)"],
  ] as const) {
    await page.goto(path)
    const link = page.getByRole('contentinfo').getByRole('link', { name, exact: true })
    await expect(link, path).toHaveAttribute('href', SOURCE_CODE_URL)
    await expect(link.locator('svg.external-link-cue[aria-hidden="true"]'), path).toBeVisible()
  }
})

// OFL condition 2 is met by serving each font's licence next to it (ADR-0007). The footer no longer
// links to them (the founder's footer redesign), so this checks the Worker still serves them;
// tests/unit/public/fonts/licences.test.ts checks the files match the packages.
test('the font licences are served next to the fonts (ADR-0007)', async ({ request }) => {
  for (const path of ['/fonts/Fredoka-OFL.txt', '/fonts/AtkinsonHyperlegibleNext-OFL.txt']) {
    const response = await request.get(path)
    expect(response.status(), path).toBe(200)
    expect(await response.text(), path).toContain('SIL OPEN FONT LICENSE')
  }
})

/** The link's underline, as the browser draws it. */
async function underline(link: Locator) {
  return link.evaluate((element) => {
    const style = getComputedStyle(element)
    return {
      line: style.textDecorationLine,
      thickness: parseFloat(style.textDecorationThickness) || 0,
    }
  })
}

test('the header shows which section the page is in', async ({ page }) => {
  const nav = page.getByRole('navigation', { name: 'Main' })
  const roles = nav.getByRole('link', { name: 'Roles' })
  const sayHello = nav.getByRole('link', { name: 'Say hello' })
  // On the list itself, Roles is the current page, for screen readers and by a thick underline,
  // not colour alone (WCAG 1.4.1).
  await page.goto('/roles')
  await expect(roles).toHaveAttribute('aria-current', 'page')
  expect(await underline(roles)).toEqual({ line: 'underline', thickness: 3 })
  // A role's page sits under Roles, so the header still marks it, as the current section.
  await page.goto('/roles/trustee')
  await expect(roles).toHaveAttribute('aria-current', 'true')
  expect(await underline(roles)).toEqual({ line: 'underline', thickness: 3 })
  await expect(sayHello).not.toHaveAttribute('aria-current')
  // The Say hello button gets the same underline on its own page.
  await page.goto('/say-hello')
  await expect(sayHello).toHaveAttribute('aria-current', 'page')
  expect(await underline(sayHello)).toEqual({ line: 'underline', thickness: 3 })
  await expect(roles).not.toHaveAttribute('aria-current')
  expect((await underline(roles)).line).toBe('none')
  await page.goto('/')
  await expect(nav.locator('[aria-current]')).toHaveCount(0)
})

// On a wide screen the content stays centred and no wider than --page-max (80rem), while the
// header and footer bands still run edge to edge. Worked out from the page's own width, so a
// visible scrollbar doesn't change the answer. Sign-in and passkey pages have a layout of their
// own and are left out.
const sitePages = publicRoutes.filter((route) => !/^\/(sign-in|passkey|oauth)/.test(route.path))

for (const width of [1920, 2560]) {
  test(`keeps the content within the page width on a ${width}px screen`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    for (const route of sitePages) {
      await page.goto(route.path)
      const { clientWidth, scrollWidth } = await page.evaluate(() => ({
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
      }))
      expect(scrollWidth, route.path).toBeLessThanOrEqual(clientWidth)
      const edge = (clientWidth - 1280) / 2
      const header = await page.getByRole('banner').boundingBox()
      expect(header?.width, route.path).toBe(clientWidth)
      const wordmark = await page.getByRole('banner').locator('.wordmark').first().boundingBox()
      expect(Math.abs(wordmark!.x - edge), route.path).toBeLessThan(1)
      const heading = await page.getByRole('heading', { level: 1 }).first().boundingBox()
      expect(heading!.x, route.path).toBeGreaterThanOrEqual(edge - 1)
      expect(heading!.x + heading!.width, route.path).toBeLessThanOrEqual(clientWidth - edge + 1)
      if (!route.focused) {
        const footer = await page.getByRole('contentinfo').boundingBox()
        expect(footer?.width, route.path).toBe(clientWidth)
      }
    }
  })
}

// The site's icon is our own placeholder mark, served from our own origin as an SVG (A1).
test('serves the icon as an SVG', async ({ request }) => {
  const response = await request.get('/favicon.svg')
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toContain('image/svg+xml')
  expect(await response.text()).toContain('<svg')
})

// A form with no introduction once sent an empty description (A7).
test('a form with no introduction has no description at all', async ({ page }) => {
  await page.goto(groupFormPath)
  await expect(page.locator('head meta[name="description"]')).toHaveCount(0)
  await expect(page.locator('head meta[property="og:description"]')).toHaveCount(0)
  await expect(page.locator('head meta[property="og:title"]')).toHaveCount(1)
})

/** The focused element's outline, as the browser draws it. */
const focusedOutline = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)

// After following a link to another public page, focus goes to the new page's heading, so a
// screen reader says where the person is, not a link that has gone (A4, as the admin does since
// #372). It draws no ring round the heading, which isn't a control.
test('moving to another page puts focus on its heading', async ({ page }) => {
  await page.goto('/')
  await waitForApp(page)
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Roles' }).click()
  await expect(page).toHaveURL(/\/roles$/)
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeFocused()
  expect(await focusedOutline(page)).toBe('none')
  // From a link in the page itself, with the keyboard, too.
  await page
    .getByRole('main')
    .getByRole('link', { name: /trustee/i })
    .first()
    .focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/roles\/trustee$/)
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeFocused()
  expect(await focusedOutline(page)).toBe('none')
})

// The sign-in layout's main isn't .site__main; with the keyboard, focus there must not draw a
// ring round the whole region (Robin, #426).
test('no main region shows a focus ring when focus moves to it', async ({ page }) => {
  for (const path of ['/', '/sign-in']) {
    await page.goto(path)
    await waitForApp(page)
    await page.keyboard.press('Tab')
    await page.evaluate(() => document.getElementById('main')!.focus())
    await expect(page.locator('#main')).toBeFocused()
    expect(await focusedOutline(page), path).toBe('none')
  }
})
