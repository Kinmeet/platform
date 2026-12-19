import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import en from '../../i18n/locales/en-GB.json' with { type: 'json' }
import { trusteeApplication } from '../../shared/forms/seeds/trustee-application'
import { storedFormExample } from '../../shared/routes'
import { TURNSTILE_ORIGIN } from '../../shared/turnstile'
import { allowedOrigins, errorSummary, sendProblem, waitForApp, watchPage } from './helpers'
import { FAKE_TOKEN, useTurnstileStandIn, watchOwnRequests, watchRealTurnstile } from './turnstile'
import { groupFormPath } from './group-form'
import { welshFormPath, welshText } from './welsh-form'

// A form built in the forms builder (ADR-0011, #173), at its own address. The end-to-end
// database holds one made-up open form there (seed-forms.ts). Sending is mocked, so nothing is
// stored; the server's checks are covered by the unit tests. Answers are made up.
const route = { path: storedFormExample, form: true }
const fill = en.forms.fill
const [checks, aboutYou, answers] = trusteeApplication.pages

/** Scans the page as it is now: each state a person can reach, not only the first page (Kit, #181). */
async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(results.violations.map((v) => ({ rule: v.id, targets: v.nodes.length }))).toEqual([])
}

/**
 * Answers every page with made-up answers and goes on to "check and send", the only step that
 * sends, so the only one with the spam check (#310, #312).
 */
async function toCheckStep(page: Page) {
  await waitForApp(page)
  await page
    .getByRole('group', { name: /18 or over/ })
    .getByLabel(fill.yes)
    .check()
  await page
    .getByRole('group', { name: /connected to anyone/ })
    .getByLabel('No', { exact: true })
    .check()
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: fill.continue }).click()
  await page.getByLabel(/What should we call you/).fill('Sample Fox')
  await page.getByLabel(/Your email address/).fill('sample.fox@example.org')
  await page.getByRole('button', { name: fill.continue }).click()
  await page.getByLabel(/Why would you like/).fill('A made-up reason for a test.')
  await page.getByRole('button', { name: fill.continue }).click()
  await expect(page.getByRole('heading', { level: 2, name: fill.review.title })).toBeVisible()
}

test('makes no third-party requests beyond the spam check, and no policy violations', async ({
  page,
  baseURL,
}) => {
  const problems = await watchPage(page, allowedOrigins(route, baseURL!), new URL(baseURL!).origin)
  const own = watchOwnRequests(page, new URL(baseURL!).origin)
  const turnstile = watchRealTurnstile(page)
  const response = await page.goto(route.path)
  expect(response?.status()).toBe(200)
  await toCheckStep(page)
  await turnstile.loaded()
  await own.settled()
  expect.soft(problems.thirdPartyRequests).toEqual([])
  expect.soft(problems.cspViolations).toEqual([])
  expect.soft(problems.pageErrors).toEqual([])
  expect.soft(problems.otherOrigins).toEqual([TURNSTILE_ORIGIN])
})

test('allows the spam check in its policy, and is not indexed', async ({ request, page }) => {
  const response = await request.get(route.path)
  expect(response.headers()['content-security-policy']).toContain(TURNSTILE_ORIGIN)
  await useTurnstileStandIn(page)
  await page.goto(route.path)
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/)
})

test('has no automatically detectable WCAG 2.2 AA failures', async ({ page, baseURL }) => {
  const own = watchOwnRequests(page, new URL(baseURL!).origin)
  const turnstile = watchRealTurnstile(page)
  await page.goto(route.path)
  await toCheckStep(page)
  await turnstile.loaded()
  await own.settled()
  await expectNoAxeViolations(page)
})

test('marks the author’s Welsh as Welsh and our own words as English', async ({ page }) => {
  await useTurnstileStandIn(page)
  await page.goto(`${welshFormPath}?lang=cy`)
  await waitForApp(page)
  await expect(page.locator('h1')).toHaveAttribute('lang', 'cy')
  await expect(page.locator('h1')).toHaveText(welshText.title)
  await expect(page.getByText(welshText.question)).toHaveAttribute('lang', 'cy')
  // A block of the author's text is marked too.
  expect(
    await page
      .getByText(welshText.note)
      .evaluate((el) => el.closest('[lang]')?.getAttribute('lang')),
  ).toBe('cy')
  const send = page.getByRole('button', { name: fill.send })
  await expect(send).toBeVisible()
  expect(await send.evaluate((el) => el.closest('[lang]')?.getAttribute('lang'))).toBe('en-GB')
  // The language in use is shown, not only announced.
  const current = page.getByRole('navigation', { name: fill.language }).locator('[aria-current]')
  await expect(current).toHaveText('Cymraeg')
  expect(await current.evaluate((el) => el.tagName)).toBe('SPAN')
  await expectNoAxeViolations(page)
})

test('answers 404 for a form that does not exist', async ({ request }) => {
  expect((await request.get('/f/no-such-form')).status()).toBe(404)
})

test.describe('filling it in', () => {
  async function open(page: Page) {
    await page.goto(route.path)
    await waitForApp(page)
    await expect(page.getByRole('heading', { level: 2, name: checks!.title })).toBeVisible()
  }

  async function firstPage(page: Page, over18 = fill.yes) {
    await page
      .getByRole('group', { name: /18 or over/ })
      .getByLabel(over18)
      .check()
    await page
      .getByRole('group', { name: /connected to anyone/ })
      .getByLabel('No', { exact: true })
      .check()
    await page.getByRole('checkbox').check()
    await page.getByRole('button', { name: fill.continue }).click()
  }

  /** The form asks people to check their answers before sending (#310, #312). */
  async function checkAndSend(page: Page) {
    await page.getByRole('button', { name: fill.continue }).click()
    await expect(page.getByRole('heading', { level: 2, name: fill.review.title })).toBeVisible()
    await page.getByRole('button', { name: trusteeApplication.presentation!.submitLabel! }).click()
  }

  test('asks for what is missing before going on', async ({ page }) => {
    await useTurnstileStandIn(page)
    await open(page)
    await page.getByRole('button', { name: fill.continue }).click()
    const summary = errorSummary(page)
    await expect(summary).toBeFocused()
    await expect(summary.getByRole('link')).toHaveCount(3)
    await expectNoAxeViolations(page)
    // A link takes you to the control itself.
    await summary.getByRole('link').first().click()
    await expect(
      page
        .getByRole('group', { name: /18 or over/ })
        .getByRole('radio')
        .first(),
    ).toBeFocused()
  })

  test('goes on when Enter is pressed in a field, and checks the page first (#211)', async ({
    page,
  }) => {
    await useTurnstileStandIn(page)
    await open(page)
    await firstPage(page)
    await expect(page.getByRole('heading', { level: 2, name: aboutYou!.title })).toBeVisible()
    // A form landmark, named by the page's heading (Robin, #247).
    await expect(page.getByRole('form', { name: aboutYou!.title })).toBeVisible()
    await page.getByLabel(/What should we call you/).press('Enter')
    // Still here, with the summary focused, and not announced a second time as an alert.
    await expect(page.getByRole('heading', { level: 2, name: aboutYou!.title })).toBeVisible()
    await expect(errorSummary(page)).toBeFocused()
    await expect(page.getByRole('alert')).toHaveCount(0)
    await page.getByLabel(/What should we call you/).fill('Sample Fox')
    await page.getByLabel(/Your email address/).fill('sample.fox@example.org')
    await page.getByLabel(/Your email address/).press('Enter')
    await expect(page.getByRole('heading', { level: 2, name: answers!.title })).toBeVisible()
  })

  test('ends without sending when the answers say so', async ({ page }) => {
    await useTurnstileStandIn(page)
    let sent = 0
    await page.route(`**/api/f/**`, async (r) => {
      if (r.request().method() === 'POST') sent += 1
      await r.fallback()
    })
    await open(page)
    await firstPage(page, fill.no)
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(
      trusteeApplication.endings![0]!.title,
    )
    expect(sent).toBe(0)
    await expectNoAxeViolations(page)
  })

  test('sends the kept answers with a spam check token, and says when it worked', async ({
    page,
  }) => {
    await useTurnstileStandIn(page)
    const bodies: Record<string, unknown>[] = []
    await page.route(`**/api/f/**`, async (r) => {
      if (r.request().method() !== 'POST') return r.fallback()
      bodies.push(r.request().postDataJSON())
      await r.fulfill({ status: 201, json: { ok: true, result: 'received' } })
    })
    await open(page)
    await firstPage(page)
    await expect(page.getByRole('heading', { level: 2, name: aboutYou!.title })).toBeVisible()
    await page.getByLabel(/What should we call you/).fill('Sample Fox')
    await page.getByLabel(/Your email address/).fill('sample.fox@example.org')
    await page.getByRole('button', { name: fill.continue }).click()
    await expect(page.getByRole('heading', { level: 2, name: answers!.title })).toBeVisible()
    await page.getByLabel(/Why would you like/).fill('A made-up reason for a test.')
    await checkAndSend(page)
    await expect(page.getByRole('heading', { level: 2, name: fill.sent })).toBeVisible()
    await expectNoAxeViolations(page)
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).toMatchObject({
      version: 1,
      locale: 'en-GB',
      turnstileToken: FAKE_TOKEN,
      answers: { over_18: true, connection: 'no', call_name: 'Sample Fox' },
    })
  })

  test('keeps the answers and says so when sending fails', async ({ page }) => {
    await useTurnstileStandIn(page)
    await page.route(`**/api/f/**`, (r) =>
      r.request().method() === 'POST' ? r.fulfill({ status: 503, json: {} }) : r.fallback(),
    )
    await open(page)
    await firstPage(page)
    await page.getByLabel(/What should we call you/).fill('Sample Fox')
    await page.getByLabel(/Your email address/).fill('sample.fox@example.org')
    await page.getByRole('button', { name: fill.continue }).click()
    await page.getByLabel(/Why would you like/).fill('A made-up reason for a test.')
    await checkAndSend(page)
    await expect(sendProblem(page)).toContainText(fill.failed)
    await expect(sendProblem(page)).toBeFocused()
    // Still on the check step, with the answers read back, ready to try again.
    await expect(page.getByRole('heading', { level: 2, name: fill.review.title })).toBeVisible()
    await expect(page.getByText('A made-up reason for a test.')).toBeVisible()
    await expectNoAxeViolations(page)
  })

  test('shows the answers the server turned down against their questions', async ({ page }) => {
    await useTurnstileStandIn(page)
    await page.route(`**/api/f/**`, (r) =>
      r.request().method() === 'POST'
        ? r.fulfill({
            status: 422,
            json: { ok: false, error: 'invalid', issues: { call_name: [{ rule: 'maxLength' }] } },
          })
        : r.fallback(),
    )
    await open(page)
    await firstPage(page)
    await page.getByLabel(/What should we call you/).fill('Sample Fox')
    await page.getByLabel(/Your email address/).fill('sample.fox@example.org')
    await page.getByRole('button', { name: fill.continue }).click()
    await page.getByLabel(/Why would you like/).fill('A made-up reason for a test.')
    await checkAndSend(page)
    // Back on the page with the answer, which says what to do.
    await expect(page.getByRole('heading', { level: 2, name: aboutYou!.title })).toBeVisible()
    const summary = errorSummary(page)
    await expect(summary).toBeFocused()
    await expect(summary.getByRole('link')).toHaveText(/What should we call you/)
    // The summary link and the field both say what to do (#308), in our words for the rule the
    // server named, with the question's own limit (#331).
    const tooLong = en.forms.issues.maxLength.replace('{max}', '60')
    await expect(summary.getByRole('link')).toContainText(tooLong)
    await expect(page.locator('[data-slot="error"]', { hasText: tooLong })).toBeVisible()
    await expect(page.getByLabel(/What should we call you/)).toHaveAccessibleDescription(
      new RegExp(tooLong.replace(/[.?]/g, '\\$&')),
    )
    await expect(page.getByLabel(/What should we call you/)).toHaveValue('Sample Fox')
  })
})

test('a removed entry can be put back where it was, from the keyboard (B29)', async ({ page }) => {
  await useTurnstileStandIn(page)
  await page.goto(groupFormPath)
  await waitForApp(page)
  const add = page.getByRole('button', { name: fill.add_entry })
  await add.click()
  await add.click()
  await page.locator('#entry-guests-0').getByRole('radio', { name: fill.yes }).check()
  await page.locator('#entry-guests-1').getByRole('radio', { name: fill.no }).check()

  await page.getByRole('button', { name: fill.remove_entry.replace('{n}', '1') }).click()
  const said = page.getByRole('status').filter({ hasText: fill.entry_removed.replace('{n}', '1') })
  await expect(said).toHaveCount(1)
  await expect(page.locator('#entry-guests-0').getByRole('radio', { name: fill.no })).toBeChecked()
  await expectNoAxeViolations(page)

  const undo = page.getByRole('button', { name: fill.undo_remove.replace('{n}', '1') })
  await undo.focus()
  await page.keyboard.press('Enter')
  // Back first, as it was, with focus on it, and the status region says it is back (Robin, #435).
  await expect(page.locator('#entry-guests-0')).toBeFocused()
  await expect(
    page.getByRole('status').filter({ hasText: fill.entry_restored.replace('{n}', '1') }),
  ).toHaveCount(1)
  await expect(page.locator('#entry-guests-0').getByRole('radio', { name: fill.yes })).toBeChecked()
  await expect(page.locator('#entry-guests-1').getByRole('radio', { name: fill.no })).toBeChecked()
  await expect(undo).toHaveCount(0)
})
