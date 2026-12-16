import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import en from '../../i18n/locales/en-GB.json' with { type: 'json' }
import { waitForApp } from './helpers'

// The light-hearted cookie note (#366). Every spec meets it as a first-time
// visitor would, so the route-by-route axe and no-third-party scans cover it too.
const note = (page: Page) => page.getByRole('region', { name: en.site.cookie_note.title })

test.describe('cookie note', () => {
  test('shows on a first visit, links to the privacy notice and sets no cookie', async ({
    page,
    context,
  }) => {
    await page.goto('/')
    await expect(note(page)).toBeVisible()
    await expect(note(page)).toContainText(en.site.cookie_note.body)
    await expect(
      note(page).getByRole('link', { name: en.site.cookie_note.privacy_link }),
    ).toHaveAttribute('href', '/privacy')
    expect(await context.cookies()).toEqual([])
  })

  test('closing it moves focus to the page and lasts for the visit, without a cookie', async ({
    page,
    context,
  }) => {
    await page.goto('/')
    await note(page).getByRole('button', { name: en.site.cookie_note.close }).click()
    await expect(note(page)).toHaveCount(0)
    await expect(page.getByRole('main')).toBeFocused()
    expect(await page.evaluate(() => sessionStorage.getItem('kinmeet-cookie-note-closed'))).toBe(
      'yes',
    )
    expect(await page.evaluate(() => localStorage.length)).toBe(0)

    await page.reload()
    await waitForApp(page)
    await expect(note(page)).toHaveCount(0)
    expect(await context.cookies()).toEqual([])
  })

  test('comes back in a new visit', async ({ browser }) => {
    for (let visit = 0; visit < 2; visit++) {
      const context = await browser.newContext()
      const page = await context.newPage()
      await page.goto('/')
      await expect(note(page)).toBeVisible()
      await note(page).getByRole('button', { name: en.site.cookie_note.close }).click()
      await context.close()
    }
  })

  test('sits in the page on a phone-sized screen, so it covers nothing', async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 800 })
    await page.goto('/')
    await expect(note(page)).toBeVisible()
    expect(await note(page).evaluate((element) => getComputedStyle(element).position)).toBe(
      'static',
    )
  })

  test('floats in the corner on a wide screen, with room left under it', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/')
    await expect(note(page)).toBeVisible()
    expect(await note(page).evaluate((element) => getComputedStyle(element).position)).toBe('fixed')
    // Scrolled to the very end, the footer's last link isn't underneath the note.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    const last = page.getByRole('contentinfo').getByRole('link').last()
    const [link, box] = [await last.boundingBox(), await note(page).boundingBox()]
    expect(link!.y + link!.height).toBeLessThanOrEqual(box!.y)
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
