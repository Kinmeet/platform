import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import en from '../../i18n/locales/en-GB.json' with { type: 'json' }
import { sayHello } from '../../shared/forms/seeds/say-hello'
import { trusteeApplication } from '../../shared/forms/seeds/trustee-application'
import { HELLO_ADDRESS } from '../../shared/contact'
import { formHomes } from '../../shared/routes'
import { hasPage } from '../../shared/site-nav'
import { errorSummary, waitForApp } from './helpers'
import { FAKE_TOKEN, useTurnstileStandIn } from './turnstile'
import { seededTrustee } from './seeded-roles'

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

  test('puts the danger note and how messages are kept above the first question', async ({
    page,
  }) => {
    // Plan 6.3, go-live condition 2: someone on a phone reads these before any question (#205).
    const firstField = page.getByLabel(/What should we call you/)
    await expect(firstField).toBeVisible()
    const before = async (heading: string) =>
      page
        .getByRole('heading', { name: heading })
        .evaluate(
          (node, field) =>
            Boolean(node.compareDocumentPosition(field!) & Node.DOCUMENT_POSITION_FOLLOWING),
          await firstField.elementHandle(),
        )
    expect(await before(hello.danger.heading)).toBe(true)
    expect(await before(hello.kept.heading)).toBe(true)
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
    await expect(page.getByRole('heading', { level: 2, name: hello.sent.title })).toBeVisible()
    await expect(page.getByText(sayHello.presentation!.confirmation!)).toBeVisible()
    await expect(page.getByText(fill.sent_label, { exact: true })).toBeVisible()
    // How a reply comes, with no promise of when (B30).
    await expect(page.getByText(hello.sent.reply)).toBeVisible()
    await expectNoAxeViolations(page)
    expect(bodies).toHaveLength(1)
    // Version 3, which migration 0036 publishes over the seeded version 2.
    expect(bodies[0]).toMatchObject({ version: 3, locale: 'en-GB', turnstileToken: FAKE_TOKEN })
    expect(bodies[0]!.answers).toEqual({
      call_name: 'Test Organiser',
      respondent: 'test.organiser@example.com',
      message: 'A made-up message for testing.',
    })
  })

  test('starts a new message after sending, which is sent as a new one (#308)', async ({
    page,
  }) => {
    const bodies = await mockSend(page, 'hello')
    const write = async (message: string) => {
      await page.getByLabel(/What should we call you/).fill('Test Organiser')
      await page.getByLabel(/Email address/).fill('test.organiser@example.com')
      await page.getByLabel(/Your message/).fill(message)
      await page.getByRole('button', { name: sayHello.presentation!.submitLabel! }).click()
      await expect(page.getByRole('heading', { level: 2, name: hello.sent.title })).toBeVisible()
    }
    await write('A made-up message for testing.')
    await page.getByRole('button', { name: hello.sent.again }).click()
    await expect(page.getByRole('heading', { level: 2, name: 'Write to us' })).toBeFocused()
    await expect(page.getByLabel(/Your message/)).toHaveValue('')
    await write('Another made-up message.')
    expect(bodies).toHaveLength(2)
    expect(bodies[1]!.submissionId).not.toBe(bodies[0]!.submissionId)
  })

  test('asks for what is missing, and sends nothing', async ({ page }) => {
    const bodies = await mockSend(page, 'hello')
    await page.getByRole('button', { name: sayHello.presentation!.submitLabel! }).click()
    const summary = errorSummary(page)
    await expect(summary).toBeFocused()
    await expect(summary.getByRole('link')).toHaveCount(3)
    // A field's error is drawn above it, under its hint, as before the engine (#308). The error
    // follows the control in the DOM, so only a real layout can show this (Kit, #313).
    const field = page.getByLabel(/What should we call you/)
    const error = page
      .locator('.forms-question')
      .filter({ has: field })
      .locator('[data-slot="error"]')
    await expect(error).toBeVisible()
    expect((await error.boundingBox())!.y).toBeLessThan((await field.boundingBox())!.y)
    await expectNoAxeViolations(page)
    expect(bodies).toHaveLength(0)
  })
})

test.describe('say hello without JavaScript', () => {
  test.use({ javaScriptEnabled: false })

  test('shows the danger note and offers email instead of the form', async ({ page }) => {
    // Public forms need JavaScript (ADR-0018); without it the page still says what to do (#206).
    await page.goto('/say-hello')
    await expect(page.getByRole('heading', { name: hello.danger.heading })).toBeVisible()
    await expect(page.getByText(hello.danger.body)).toBeVisible()
    const email = page.getByRole('link', { name: HELLO_ADDRESS })
    await expect(email).toBeVisible()
    await expect(email).toHaveAttribute('href', `mailto:${HELLO_ADDRESS}`)
    // How messages are kept is true only of the form, so it isn't shown beside email.
    await expect(page.getByRole('heading', { name: hello.kept.heading })).toHaveCount(0)
    await expect(page.getByText(fill.loading)).toBeHidden()
    // The accessibility scan needs scripts, so it runs on the page with them on (above).
  })
})

test.describe('the trustee application without JavaScript', () => {
  test.use({ javaScriptEnabled: false })

  test('says it needs JavaScript, and offers no email address', async ({ page }) => {
    // An emailed application would reach the hello inbox's readers, not the application's (#242).
    await page.goto('/roles/trustee/apply')
    // Playwright's text search skips noscript, so the paragraph is found by its place.
    await expect(page.locator('noscript p')).toHaveText(fill.noscript)
    await expect(page.locator('a[href^="mailto:"]')).toHaveCount(0)
    await expect(page.getByText(fill.loading)).toBeHidden()
  })
})

test.describe('the trustee application', () => {
  const [checks] = trusteeApplication.pages
  // Its pages, then the step where the answers are checked before sending (#310, #312).
  const steps = [...trusteeApplication.pages.map((p) => p.title!), fill.review.title]

  test.beforeEach(async ({ page }) => {
    await useTurnstileStandIn(page)
    await page.goto('/roles/trustee/apply')
    await waitForApp(page)
  })

  test('has its own form, in the focused layout', async ({ page }) => {
    // Each step's title is the page's heading, under what the application is for (#308).
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(checks!.title!)
    await expect(
      page.getByText(en.apply.applying_for.replace('{role}', seededTrustee.text.title)),
    ).toBeVisible()
    await expect(page.locator('footer')).toHaveCount(0)
    // One of the two progress views shows at a time: the step list from 56rem, the line and bar
    // on a phone (Kit, #313).
    const list = page.getByRole('list', { name: en.apply.steps_label })
    const line = page.getByText(
      en.apply.progress
        .replace('{step}', '1')
        .replace('{count}', String(steps.length))
        .replace('{title}', checks!.title!),
    )
    const wide = page.viewportSize()!.width >= 56 * 16
    await expect(wide ? list : line).toBeVisible()
    await expect(wide ? line : list).toBeHidden()
  })

  test('keeps its steps while an answer that will end it is only chosen (#316)', async ({
    page,
  }) => {
    // Answering No must not give away that the form is about to end: the steps change only once
    // the person continues, as they did before the engine.
    const count = String(steps.length)
    const wide = page.viewportSize()!.width >= 56 * 16
    const progress = wide
      ? page.getByRole('list', { name: en.apply.steps_label })
      : page.getByText(
          en.apply.progress
            .replace('{step}', '1')
            .replace('{count}', count)
            .replace('{title}', checks!.title!),
        )
    const shown = async () =>
      wide
        ? await expect(progress.locator('.forms-steps__title')).toHaveText(steps)
        : await expect(progress).toBeVisible()
    await shown()
    await page
      .getByRole('group', { name: /18 or over/ })
      .getByLabel(fill.no, { exact: true })
      .check()
    await shown()
    await page
      .getByRole('group', { name: /18 or over/ })
      .getByLabel(fill.yes)
      .check()
    await shown()
  })

  test('sends, then says what happens next, and the header stops offering to leave (#308)', async ({
    page,
  }) => {
    const bodies = await mockSend(page, 'trustee')
    await expect(page.getByRole('link', { name: en.site.leave })).toBeVisible()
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
    await page.getByLabel(/What should we call you/).fill('Test Applicant')
    await page.getByLabel(/Your email address/).fill('test.applicant@example.org')
    await page.getByRole('button', { name: fill.continue }).click()
    await page.getByLabel(/Why would you like/).fill('A made-up reason for a test.')
    // The application is checked before it is sent (#310, #312).
    await page.getByRole('button', { name: fill.continue }).click()
    await expect(page.getByRole('heading', { name: fill.review.title })).toBeVisible()
    await page.getByRole('button', { name: trusteeApplication.presentation!.submitLabel! }).click()
    await expect(page.getByRole('heading', { level: 1, name: en.apply.sent.title })).toBeFocused()
    await expect(page.getByText(en.apply.sent.keep_a_note)).toBeVisible()
    await expect(page.getByRole('heading', { level: 2, name: en.apply.sent.next })).toBeVisible()
    await expect(page.getByRole('link', { name: en.site.leave })).toHaveCount(0)
    // One way back to the roles list (#303, Theo on #313), in the page: the header has none, so
    // it isn't said twice (A25).
    const back = page.getByRole('link', { name: en.apply.sent.back_to_roles })
    await expect(back).toHaveCount(1)
    await expect(back).toHaveAttribute('href', '/roles')
    await expect(
      page.getByRole('banner').getByRole('link', { name: en.apply.sent.back_to_roles }),
    ).toHaveCount(0)
    await expectNoAxeViolations(page)
    expect(bodies).toHaveLength(1)

    // A new application, reached by links, offers to leave again (Kit, #313).
    await back.click()
    await expect(page).toHaveURL(/\/roles$/)
    await page.locator('a[href="/roles/trustee"]').filter({ visible: true }).first().click()
    await page.locator('a[href="/roles/trustee/apply"]').filter({ visible: true }).first().click()
    await expect(page).toHaveURL(/\/roles\/trustee\/apply$/)
    await expect(page.getByRole('link', { name: en.site.leave })).toBeVisible()
  })

  test('loads the spam check on its check step, and not before (Nadia, #81)', async ({ page }) => {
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
    await fresh.getByRole('button', { name: fill.continue }).click()
    await expect(fresh.getByRole('heading', { level: 1, name: /Your answers/ })).toBeVisible()
    await fresh.getByLabel(/Why would you like/).fill('A made-up reason for a test.')
    expect(turnstile.hits(), 'no spam check before the check step').toBe(0)
    // The last page of questions passes the scan too, as it did before the check step (Kit, #194).
    await expectNoAxeViolations(fresh)
    // Sending is only from the check step, so the spam check loads there (#310).
    await fresh.getByRole('button', { name: fill.continue }).click()
    await expect(fresh.getByRole('heading', { name: fill.review.title })).toBeVisible()
    await expect.poll(() => turnstile.hits(), { message: 'spam check should load' }).toBe(1)
    // The check step, with its answers read back and the spam check, passes the scan (Kit, #194).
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
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      trusteeApplication.endings![0]!.title,
    )
    expect(bodies).toHaveLength(0)
    await expectNoAxeViolations(page)
    // Back, in case the answer was a slip, with the answers still there (#16, #308).
    await page.getByRole('button', { name: fill.back }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(checks!.title!)
    await expect(page.getByRole('checkbox')).toBeChecked()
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

test("/f/trustee moves for good to the open role's application (ADR-0020)", async ({ request }) => {
  const response = await request.get('/f/trustee', { maxRedirects: 0 })
  expect(response.status()).toBe(301)
  expect(new URL(response.headers().location!, 'http://x').pathname).toBe('/roles/trustee/apply')
})
