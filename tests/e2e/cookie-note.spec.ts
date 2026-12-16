import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import en from '../../i18n/locales/en-GB.json' with { type: 'json' }
import { hasPage } from '../../shared/site-nav'
import { waitForApp } from './helpers'

// The light-hearted cookie note (#366). Every spec meets it as a first-time
// visitor would, so the route-by-route axe and no-third-party scans cover it too.
const note = (page: Page) => page.getByRole('region', { name: en.site.cookie_note.title })
const closeButton = (page: Page) =>
  note(page).getByRole('button', { name: en.site.cookie_note.close })
const FLAG = 'kinmeet-cookie-note-closed'

test.describe('cookie note', () => {
  test('shows on a first visit and sets no cookie', async ({ page, context }) => {
    await page.goto('/')
    await expect(note(page)).toBeVisible()
    await expect(note(page)).toContainText(en.site.cookie_note.body)
    // The privacy notice link waits for its page: a draft page has no public link.
    await expect(
      note(page).getByRole('link', { name: en.site.cookie_note.privacy_link }),
    ).toHaveCount(hasPage('/privacy') ? 1 : 0)
    expect(await context.cookies()).toEqual([])
  })

  test('closing it moves focus to the page and lasts for the visit, without a cookie', async ({
    page,
    context,
  }) => {
    await page.goto('/')
    await closeButton(page).click()
    await expect(note(page)).toHaveCount(0)
    await expect(page.getByRole('main')).toBeFocused()
    expect(await page.evaluate((key) => sessionStorage.getItem(key), FLAG)).toBe('yes')
    expect(await page.evaluate(() => localStorage.length)).toBe(0)

    await page.reload()
    await waitForApp(page)
    await expect(note(page)).toHaveCount(0)
    expect(await context.cookies()).toEqual([])
  })

  test('comes back in a new tab, because closing is kept for that tab only', async ({
    page,
    context,
  }) => {
    await page.goto('/')
    await closeButton(page).click()
    await expect(note(page)).toHaveCount(0)
    // A new tab shares localStorage and cookies with the first, but not sessionStorage.
    const second = await context.newPage()
    await second.goto('/')
    await expect(note(second)).toBeVisible()
  })

  test('sits in the page above the footer on a phone-sized screen, so it covers nothing', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 412, height: 800 })
    await page.goto('/')
    await expect(note(page)).toBeVisible()
    expect(await note(page).evaluate((element) => getComputedStyle(element).position)).toBe(
      'static',
    )
    // After the page's content, so appearing once the app loads doesn't push the page down.
    const main = await page.getByRole('main').boundingBox()
    const box = await note(page).boundingBox()
    expect(box!.y).toBeGreaterThanOrEqual(main!.y + main!.height)
  })

  test('has no automatically detectable WCAG 2.2 AA failures', async ({ page }) => {
    await page.goto('/')
    await expect(note(page)).toBeVisible()
    const results = await new AxeBuilder({ page })
      .include('.cookie-note')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze()
    expect(results.violations).toEqual([])
    expect(results.incomplete.filter((rule) => rule.id === 'color-contrast')).toEqual([])
  })
})

// Where it floats: a desktop-sized window, without the phone project's touch and pixel density.
test.describe('cookie note on a wide screen', () => {
  test.use({
    viewport: { width: 1280, height: 720 },
    isMobile: false,
    hasTouch: false,
    deviceScaleFactor: 1,
  })

  async function openWide(page: Page) {
    await page.goto('/')
    await waitForApp(page)
    await expect(note(page)).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    // The note has been measured, so the page knows how much room to leave.
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.style.getPropertyValue('--cookie-note-space')),
      )
      .not.toBe('')
  }

  test('floats in the corner, with room left under it at the end of the page', async ({ page }) => {
    await openWide(page)
    expect(await note(page).evaluate((element) => getComputedStyle(element).position)).toBe('fixed')
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    const last = page.getByRole('contentinfo').getByRole('link').last()
    const [link, box] = [await last.boundingBox(), await note(page).boundingBox()]
    expect(link!.y + link!.height).toBeLessThanOrEqual(box!.y)
  })

  test('never hides the control that has keyboard focus (WCAG 2.4.11)', async ({ page }) => {
    await openWide(page)
    // This is the check that fails if the scroll-padding fix is removed: today's pages put no
    // focusable control in the note's corner, so the tabbing check below passes either way. Keep both.
    // The page keeps at least the note's height clear at the bottom when it scrolls focus into view.
    const [padding, height] = await page.evaluate(() => [
      parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom),
      document.querySelector<HTMLElement>('.cookie-note')!.getBoundingClientRect().height,
    ])
    expect(padding).toBeGreaterThan(height)
    // And no control is left under it while tabbing through the page.
    const hidden: string[] = []
    for (let step = 0; step < 80; step++) {
      await page.keyboard.press('Tab')
      const result = await page.evaluate(() => {
        const focused = document.activeElement as HTMLElement | null
        if (!focused || focused === document.body) return 'done'
        const cover = document.querySelector('.cookie-note')
        if (!cover || cover.contains(focused)) return 'ok'
        const box = focused.getBoundingClientRect()
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
        return hit && cover.contains(hit) ? focused.outerHTML.slice(0, 80) : 'ok'
      })
      if (result === 'done') break
      if (result !== 'ok') hidden.push(result)
    }
    expect(hidden).toEqual([])
  })
})
