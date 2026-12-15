import { expect, test, type Page } from '@playwright/test'
import en from '../../i18n/locales/en-GB.json' with { type: 'json' }
import { trusteeApplication } from '../../shared/forms/seeds/trustee-application'
import { waitForApp } from './helpers'
import { useTurnstileStandIn } from './turnstile'

// Leaving a public form with answers typed but not sent asks first (APP-17, #216). A link within
// the site asks in our words; a reload or closing the tab gets the browser's own question. Nothing
// asks when nothing was typed, once the answers are sent, on an ending, or from the application's
// Leave link, whose words already say the answers won't be kept. Answers are made up.
const fill = en.forms.fill

/** Every dialog the page opens, answered with `accept` (true leaves, false stays). */
function answerDialogs(page: Page, accept: boolean) {
  const seen: { type: string; message: string }[] = []
  page.on('dialog', async (dialog) => {
    seen.push({ type: dialog.type(), message: dialog.message() })
    await (accept ? dialog.accept() : dialog.dismiss())
  })
  return seen
}

const firstBannerLink = (page: Page) => page.getByRole('banner').getByRole('link').first()

test.describe('say hello', () => {
  test.beforeEach(async ({ page }) => {
    await useTurnstileStandIn(page)
    await page.goto('/say-hello')
    await waitForApp(page)
  })

  test('leaves by a link without asking when nothing was typed', async ({ page }) => {
    const dialogs = answerDialogs(page, false)
    await firstBannerLink(page).click()
    await expect(page).not.toHaveURL(/\/say-hello$/)
    expect(dialogs).toEqual([])
  })

  test('asks before a link leaves typed answers, and stays when told to', async ({ page }) => {
    const dialogs = answerDialogs(page, false)
    const name = page.getByLabel(/What should we call you/)
    await name.fill('Test Person')
    await firstBannerLink(page).click()
    await expect.poll(() => dialogs.length).toBe(1)
    expect(dialogs[0]).toEqual({ type: 'confirm', message: fill.leave_warning })
    await expect(page).toHaveURL(/\/say-hello$/)
    await expect(name).toHaveValue('Test Person')
  })

  test('leaves when told to, and the new page load does not ask again', async ({ page }) => {
    const dialogs = answerDialogs(page, true)
    await page.getByLabel(/What should we call you/).fill('Test Person')
    await firstBannerLink(page).click()
    await expect(page).not.toHaveURL(/\/say-hello$/)
    await page.waitForLoadState('load')
    expect(dialogs.map((d) => d.type)).toEqual(['confirm'])
  })

  test('has the browser ask before a reload loses typed answers', async ({ page }) => {
    const dialogs = answerDialogs(page, true)
    await page.getByLabel(/What should we call you/).fill('Test Person')
    await page.reload()
    await waitForApp(page)
    expect(dialogs.map((d) => d.type)).toEqual(['beforeunload'])
  })

  test('does not ask on a reload once the answers are cleared again', async ({ page }) => {
    const dialogs = answerDialogs(page, true)
    const name = page.getByLabel(/What should we call you/)
    await name.fill('Test Person')
    await name.fill('')
    await page.reload()
    await waitForApp(page)
    expect(dialogs).toEqual([])
  })
})

test.describe('the trustee application', () => {
  test.beforeEach(async ({ page }) => {
    await useTurnstileStandIn(page)
    await page.goto('/roles/trustee/apply')
    await waitForApp(page)
  })

  async function answerTheChecks(page: Page, over18: 'yes' | 'no') {
    await page
      .getByRole('group', { name: /18 or over/ })
      .getByLabel(over18 === 'yes' ? fill.yes : fill.no)
      .check()
    await page
      .getByRole('group', { name: /connected to anyone/ })
      .getByLabel('No', { exact: true })
      .check()
    await page.getByRole('checkbox').check()
  }

  test('leaves by its Leave link without asking, since the link says so', async ({ page }) => {
    const dialogs = answerDialogs(page, false)
    await answerTheChecks(page, 'yes')
    await page.getByRole('link', { name: en.site.leave }).click()
    await expect(page).toHaveURL(/\/roles\/trustee$/)
    await page.waitForLoadState('load')
    expect(dialogs).toEqual([])
  })

  test('does not ask on a reload from an ending', async ({ page }) => {
    const dialogs = answerDialogs(page, true)
    await answerTheChecks(page, 'no')
    await page.getByRole('button', { name: fill.continue }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      trusteeApplication.endings![0]!.title,
    )
    await page.reload()
    await waitForApp(page)
    expect(dialogs).toEqual([])
  })

  test('does not ask once the answers are sent', async ({ page }) => {
    await page.route('**/api/f/trustee', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      await route.fulfill({ status: 201, json: { ok: true, result: 'received' } })
    })
    const dialogs = answerDialogs(page, true)
    await answerTheChecks(page, 'yes')
    await page.getByRole('button', { name: fill.continue }).click()
    await page.getByLabel(/What should we call you/).fill('Test Applicant')
    await page.getByLabel(/Your email address/).fill('test.applicant@example.org')
    await page.getByRole('button', { name: fill.continue }).click()
    await page.getByLabel(/Why would you like/).fill('A made-up reason for a test.')
    await page.getByRole('button', { name: trusteeApplication.presentation!.submitLabel! }).click()
    await expect(page.getByRole('heading', { level: 1, name: en.apply.sent.title })).toBeVisible()
    await page.reload()
    await waitForApp(page)
    expect(dialogs).toEqual([])
  })
})
