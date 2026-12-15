import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import en from '../../i18n/locales/en-GB.json' with { type: 'json' }
import { trusteeApplication } from '../../shared/forms/seeds/trustee-application'
import { storedFormExample } from '../../shared/routes'
import { TURNSTILE_ORIGIN } from '../../shared/turnstile'
import { allowedOrigins, waitForApp, watchPage } from './helpers'
import { FAKE_TOKEN, useTurnstileStandIn, watchOwnRequests, watchRealTurnstile } from './turnstile'

// A form built in the forms builder (ADR-0011, #173), at its own address. The end-to-end
// database holds one made-up open form there (seed-forms.ts). Sending is mocked, so nothing is
// stored; the server's checks are covered by the unit tests. Answers are made up.
const route = { path: storedFormExample, form: true }
const fill = en.forms.fill
const [checks, aboutYou, answers] = trusteeApplication.pages

test('makes no third-party requests beyond the spam check, and no policy violations', async ({
  page,
  baseURL,
}) => {
  const problems = await watchPage(page, allowedOrigins(route, baseURL!), new URL(baseURL!).origin)
  const own = watchOwnRequests(page, new URL(baseURL!).origin)
  const turnstile = watchRealTurnstile(page)
  const response = await page.goto(route.path)
  expect(response?.status()).toBe(200)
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
  await turnstile.loaded()
  await own.settled()
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(results.violations.map((v) => ({ rule: v.id, targets: v.nodes.length }))).toEqual([])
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

  test('asks for what is missing before going on', async ({ page }) => {
    await useTurnstileStandIn(page)
    await open(page)
    await page.getByRole('button', { name: fill.continue }).click()
    const summary = page.getByRole('alert')
    await expect(summary).toBeFocused()
    await expect(summary.getByRole('link')).toHaveCount(3)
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
    await page.getByRole('button', { name: trusteeApplication.presentation!.submitLabel! }).click()
    await expect(page.getByRole('heading', { level: 2, name: fill.sent })).toBeVisible()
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
    await page.getByRole('button', { name: trusteeApplication.presentation!.submitLabel! }).click()
    await expect(page.getByRole('alert')).toContainText(fill.failed)
    await expect(page.getByLabel(/Why would you like/)).toHaveValue('A made-up reason for a test.')
  })
})
