import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import en from '../../i18n/locales/en-GB.json' with { type: 'json' }
import { sayHello } from '../../shared/forms/seeds/say-hello'
import { trusteeApplication } from '../../shared/forms/seeds/trustee-application'
import { formHomes } from '../../shared/routes'
import { hasPage } from '../../shared/site-nav'
import { errorSummary, waitForApp } from './helpers'
import { FAKE_TOKEN, useTurnstileStandIn } from './turnstile'

// Say hello and the trustee application at their own addresses (ADR-0011 phase 4, #173), drawn
// by the forms engine from the forms migration 0011 stores. The filling in itself is covered on
// the made-up form in stored-form.spec.ts, which has the same questions as the trustee
// application; these check each address has its own form, its notes and its sending. Sending is
// mocked, so nothing is stored. Names and addresses are made up.
const fill = en.forms.fill
const hello = en.hello

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(results.violations.map((v) => ({ rule: v.id, targets: v.nodes.length }))).toEqual([])
}

/** Answers each send as stored, and records the bodies. */
async function mockSend(page: Page, slug: string) {
  const bodies: Record<string, unknown>[] = []
  await page.route(`**/api/f/${slug}`, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    bodies.push(route.request().postDataJSON())
    await route.fulfill({ status: 201, json: { ok: true, result: 'received' } })
  })
  return bodies
}

test.describe('say hello', () => {
  test.beforeEach(async ({ page }) => {
    await useTurnstileStandIn(page)
    await page.goto('/say-hello')
    await waitForApp(page)
  })

  test('has its form and its notes', async ({ page }) => {
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(sayHello.presentation!.title!)
    await expect(page.getByRole('heading', { level: 2, name: 'Write to us' })).toBeVisible()
    for (const label of ['What should we call you?', 'Email address', 'Your message'])
      await expect(page.getByLabel(new RegExp(label.replace('?', '\\?')))).toBeVisible()
    await expect(page.getByRole('heading', { name: hello.kept.heading })).toBeVisible()
    await expect(page.getByText(hello.kept.safety)).toBeVisible()
    await expect(page.getByRole('heading', { name: hello.danger.heading })).toBeVisible()
  })

  test('links the privacy notice only once its page exists', async ({ page }) => {
    await expect(page.getByRole('link', { name: hello.kept.privacy_link })).toHaveCount(
      hasPage('/privacy') ? 1 : 0,
    )
  })

  test('sends the three answers with a spam check token, and says thank you', async ({ page }) => {
    const bodies = await mockSend(page, 'hello')
    await page.getByLabel(/What should we call you/).fill('Test Organiser')
    await page.getByLabel(/Email address/).fill('test.organiser@example.com')
    await page.getByLabel(/Your message/).fill('A made-up message for testing.')
    await page.getByRole('button', { name: sayHello.presentation!.submitLabel! }).click()
    await expect(page.getByRole('heading', { level: 2, name: fill.sent })).toBeVisible()
    await expect(page.getByText(sayHello.presentation!.confirmation!)).toBeVisible()
    await expectNoAxeViolations(page)
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).toMatchObject({ version: 1, locale: 'en-GB', turnstileToken: FAKE_TOKEN })
    expect(bodies[0]!.answers).toEqual({
      call_name: 'Test Organiser',
      respondent: 'test.organiser@example.com',
      message: 'A made-up message for testing.',
    })
  })

  test('asks for what is missing, and sends nothing', async ({ page }) => {
    const bodies = await mockSend(page, 'hello')
    await page.getByRole('button', { name: sayHello.presentation!.submitLabel! }).click()
    const summary = errorSummary(page)
    await expect(summary).toBeFocused()
    await expect(summary.getByRole('link')).toHaveCount(3)
    await expectNoAxeViolations(page)
    expect(bodies).toHaveLength(0)
  })
})

test.describe('the trustee application', () => {
  const [checks] = trusteeApplication.pages

  test.beforeEach(async ({ page }) => {
    await useTurnstileStandIn(page)
    await page.goto('/roles/trustee/apply')
    await waitForApp(page)
  })

  test('has its own form, in the focused layout', async ({ page }) => {
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      trusteeApplication.presentation!.title!,
    )
    await expect(page.getByRole('heading', { level: 2, name: checks!.title })).toBeVisible()
    await expect(page.locator('footer')).toHaveCount(0)
  })

  test('loads the spam check on its last page, and not before (Nadia, #81)', async ({ page }) => {
    // A fresh page with its own stand-in, so its count starts here.
    const fresh = await page.context().newPage()
    const turnstile = await useTurnstileStandIn(fresh)
    await fresh.goto('/roles/trustee/apply')
    await waitForApp(fresh)
    await fresh
      .getByRole('group', { name: /18 or over/ })
      .getByLabel(fill.yes)
      .check()
    await fresh
      .getByRole('group', { name: /connected to anyone/ })
      .getByLabel('No', { exact: true })
      .check()
    await fresh.getByRole('checkbox').check()
    await fresh.getByRole('button', { name: fill.continue }).click()
    await fresh.getByLabel(/What should we call you/).fill('Test Applicant')
    await fresh.getByLabel(/Your email address/).fill('test.applicant@example.org')
    expect(turnstile.hits(), 'no spam check before the last page').toBe(0)
    await fresh.getByRole('button', { name: fill.continue }).click()
    await expect(fresh.getByRole('heading', { level: 2, name: /Your answers/ })).toBeVisible()
    await expect.poll(() => turnstile.hits(), { message: 'spam check should load' }).toBe(1)
    // The last page, with its answers read back and the spam check, passes the scan (Kit, #194).
    await expectNoAxeViolations(fresh)
    await fresh.close()
  })

  test('ends on its own page for someone under 18, and sends nothing', async ({ page }) => {
    const bodies = await mockSend(page, 'trustee')
    await page
      .getByRole('group', { name: /18 or over/ })
      .getByLabel(fill.no)
      .check()
    await page
      .getByRole('group', { name: /connected to anyone/ })
      .getByLabel('No', { exact: true })
      .check()
    await page.getByRole('checkbox').check()
    await page.getByRole('button', { name: fill.continue }).click()
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(
      trusteeApplication.endings![0]!.title,
    )
    expect(bodies).toHaveLength(0)
    await expectNoAxeViolations(page)
  })
})

for (const [slug, home] of Object.entries(formHomes)) {
  test(`/f/${slug} moves for good to ${home}`, async ({ request }) => {
    const response = await request.get(`/f/${slug}`, { maxRedirects: 0 })
    expect(response.status()).toBe(301)
    expect(new URL(response.headers().location!, 'http://x').pathname).toBe(home)
  })
}

test('a role that is not open has no application page', async ({ request }) => {
  expect((await request.get('/roles/treasurer/apply')).status()).toBe(404)
})
