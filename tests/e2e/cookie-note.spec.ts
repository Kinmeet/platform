import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import en from '../../i18n/locales/en-GB.json' with { type: 'json' }

// The light-hearted cookie note (#366). The other specs start with it closed
// (playwright.config.ts); these start as a first-time visitor.
test.use({ storageState: { cookies: [], origins: [] } })

const note = (page: import('@playwright/test').Page) =>
  page.getByRole('region', { name: en.site.cookie_note.label })

test.describe('cookie note', () => {
  test('shows on a first visit, links to the privacy notice and sets no cookie', async ({
    page,
    context,
  }) => {
    await page.goto('/')
    await expect(note(page)).toBeVisible()
    await expect(note(page)).toContainText(en.site.cookie_note.title)
    await expect(
      note(page).getByRole('link', { name: en.site.cookie_note.privacy_link }),
    ).toHaveAttribute('href', '/privacy')
    expect(await context.cookies()).toEqual([])
  })

  test('stays closed once closed, still without a cookie', async ({ page, context }) => {
    await page.goto('/')
    await note(page).getByRole('button', { name: en.site.cookie_note.close }).click()
    await expect(note(page)).toHaveCount(0)
    await page.reload()
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(note(page)).toHaveCount(0)
    expect(await context.cookies()).toEqual([])
  })

  test('does not take focus from the page', async ({ page }) => {
    await page.goto('/')
    await expect(note(page)).toBeVisible()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('link', { name: en.site.skip_link })).toBeFocused()
  })

  test('has no automatically detectable WCAG 2.2 AA failures', async ({ page }) => {
    await page.goto('/')
    await expect(note(page)).toBeVisible()
    const results = await new AxeBuilder({ page })
      .include('.cookie-note')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze()
    expect(results.violations).toEqual([])
  })
})
