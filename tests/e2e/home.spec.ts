import { expect, test } from '@playwright/test'
import en from '../../i18n/locales/en-GB.json' with { type: 'json' }
import { SOURCE_CODE_URL } from '../../shared/site-nav'
import { seededDrafts, seededTrustee } from './seeded-roles'

// The pre-launch home page (#12).
test.describe('home page', () => {
  test('has one main heading', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(en.home.hero.title)
  })

  test('lists listed and open roles only (Q3, ADR-0020)', async ({ page }) => {
    await page.goto('/')
    const list = page
      .locator('#roles')
      .getByRole('listitem')
      .filter({ has: page.locator('h3') })
    await expect(list).toHaveCount(1)
    await expect(list.getByRole('heading', { level: 3 })).toHaveText(seededTrustee.text.title)
    for (const draft of seededDrafts) {
      await expect(page.getByText(draft.text.title, { exact: true })).toHaveCount(0)
    }
  })

  test('labels the illustration', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('img', { name: en.home.hero.art_label })).toBeVisible()
  })

  test('says the policies are adopted before anyone volunteers and public before the first meet', async ({
    page,
  }) => {
    await page.goto('/')
    const band = page.getByRole('region', { name: en.home.parents.title })
    await expect(band).toContainText('adopt both before anyone volunteers at a meet')
    await expect(band).toContainText('be public before the first one')
    // Trustees aren't appointed yet, and "meet" is said once (A21).
    expect((await band.locator('p').first().textContent())?.match(/\bmeet/g)).toHaveLength(1)
  })

  test('has a title that says what the page is for', async ({ page }) => {
    await page.goto('/')
    // The title already names the site, so the name isn't added again (A19).
    await expect(page).toHaveTitle('Help us start Kinmeet')
  })

  // A link preview shows the description whole, so it stands on its own and is short (A24).
  test('has a description that fits a link preview', async ({ page }) => {
    await page.goto('/')
    const description = page.locator('head meta[name="description"]')
    await expect(description).toHaveAttribute('content', en.home.description)
    expect(en.home.description.length).toBeLessThanOrEqual(155)
  })

  test('every link on the page goes somewhere that exists', async ({ page, request }) => {
    await page.goto('/')
    const links = await page
      .locator('a[href]')
      .evaluateAll((anchors) => anchors.map((anchor) => (anchor as HTMLAnchorElement).href))
    const origin = new URL(page.url()).origin
    for (const href of new Set(links)) {
      const url = new URL(href)
      // The footer's source code link (AGPL section 13) is the only link off
      // the site; site-shell.spec.ts checks it. Only our own pages are fetched.
      if (url.origin !== origin) {
        expect(href).toBe(SOURCE_CODE_URL)
        continue
      }
      const response = await request.get(url.pathname)
      expect(response.status(), href).toBe(200)
      if (url.hash && url.pathname === '/') {
        await expect(page.locator(url.hash), href).toHaveCount(1)
      }
    }
  })

  // The role cards and the "Here as a parent?" band share one inset, and a role's button sits
  // centred beside its words and tags, not pinned to the top of the card.
  test('lines up the text in the role cards and the parents band', async ({ page }) => {
    await page.goto('/')
    const roleTitle = await page.locator('#roles h3').first().boundingBox()
    const bandTitle = await page.locator('#parents-title').boundingBox()
    if (!roleTitle || !bandTitle) throw new Error('role or band title not rendered')
    expect(Math.abs(roleTitle.x - bandTitle.x)).toBeLessThanOrEqual(1)
  })

  // From 56rem (home.css) the role card is a grid, with the button centred beside the words.
  test('centres the role button on the card on wide screens', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'mobile', 'phones stack the button under the tags')
    await page.goto('/')
    const item = await page.locator('.role-list__item').first().boundingBox()
    const button = await page.locator('.role-list__link').first().boundingBox()
    if (!item || !button) throw new Error('role card or button not rendered')
    const itemMiddle = item.y + item.height / 2
    const buttonMiddle = button.y + button.height / 2
    expect(Math.abs(itemMiddle - buttonMiddle)).toBeLessThanOrEqual(2)
  })
})
