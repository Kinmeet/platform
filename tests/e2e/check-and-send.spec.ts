import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import en from '../../i18n/locales/en-GB.json' with { type: 'json' }
import { errorSummary, sendProblem, waitForApp } from './helpers'
import { reviewForm, reviewFormPath } from './review-form'
import { TURNSTILE_ORIGIN } from '../../shared/turnstile'
import { FAKE_TOKEN, useTurnstileStandIn } from './turnstile'

// A stored form with a "check and send" step (#310), seeded by seed-forms.ts: the person reads
// their answers back, can change a page, and sends from there. Sending is mocked, so nothing is
// stored. Answers are made up.
const fill = en.forms.fill
const [choices, words] = reviewForm.pages
const submit = reviewForm.presentation!.submitLabel!

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(results.violations.map((v) => ({ rule: v.id, targets: v.nodes.length }))).toEqual([])
}

async function open(page: Page) {
  await useTurnstileStandIn(page)
  await page.goto(reviewFormPath)
  await waitForApp(page)
  await expect(page.getByRole('heading', { level: 2, name: choices!.title })).toBeVisible()
}

async function toCheck(page: Page) {
  await page.getByLabel(fill.other_option).check()
  await page.getByLabel(new RegExp(fill.other)).fill('Sample Group')
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: fill.continue }).click()
  await expect(page.getByRole('heading', { level: 2, name: words!.title })).toBeVisible()
  await page.getByRole('button', { name: fill.continue }).click()
  await expect(page.getByRole('heading', { level: 2, name: fill.review.title })).toBeFocused()
}

test('shows the rules link before the box, and the author’s message when it is left empty', async ({
  page,
}) => {
  await open(page)
  const link = page.getByRole('link', { name: 'Read the sample rules (opens in a new tab)' })
  await expect(link).toHaveAttribute('target', '_blank')
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  await page.getByRole('button', { name: fill.continue }).click()
  await expect(errorSummary(page)).toContainText(
    'Tick the box to carry on, or go back if a sample rule applies.',
  )
  await expectNoAxeViolations(page)
})

test('reads the answers back, changes a page, and sends from the check', async ({ page }) => {
  const bodies: Record<string, unknown>[] = []
  await page.route('**/api/f/**', async (r) => {
    if (r.request().method() !== 'POST') return r.fallback()
    bodies.push(r.request().postDataJSON())
    await r.fulfill({ status: 201, json: { ok: true, result: 'received' } })
  })
  await open(page)
  await toCheck(page)
  const first = page.getByRole('region', { name: choices!.title })
  await expect(first.getByRole('definition')).toHaveText(['Sample Group', fill.review.confirmed])
  const second = page.getByRole('region', { name: words!.title })
  await expect(second.getByRole('definition')).toHaveText([fill.review.not_answered])
  await expectNoAxeViolations(page)

  // Change goes to that page; Continue comes back through the route.
  await second.getByRole('button', { name: `Change your answers: ${words!.title}` }).click()
  await expect(page.getByRole('heading', { level: 2, name: words!.title })).toBeFocused()
  await page.getByLabel(/Anything else/).fill('A made-up answer.\nOn two lines.')
  await page.getByRole('button', { name: fill.continue }).click()
  await expect(second.getByRole('definition')).toHaveText('A made-up answer.\nOn two lines.')

  await page.getByRole('button', { name: submit }).click()
  await expect(page.getByRole('heading', { level: 2, name: fill.sent })).toBeVisible()
  expect(bodies).toHaveLength(1)
  expect(bodies[0]).toMatchObject({
    turnstileToken: FAKE_TOKEN,
    answers: {
      colour: 'other',
      'colour:other': 'Sample Group',
      rules: true,
      more: 'A made-up answer.\nOn two lines.',
    },
  })
})

test('goes Back from the check to the last page', async ({ page }) => {
  await open(page)
  await toCheck(page)
  await page.getByRole('button', { name: fill.back }).click()
  await expect(page.getByRole('heading', { level: 2, name: words!.title })).toBeFocused()
})

test('offers to try the spam check again when it could not load, saying so once', async ({
  page,
}) => {
  const turnstile = en.forms.turnstile
  await page.route('**/api/f/**', (r) =>
    r.request().method() === 'POST'
      ? r.fulfill({ status: 201, json: { ok: true, result: 'received' } })
      : r.fallback(),
  )
  // The script fails to load at first, as on a patchy connection, then loads on the retry.
  await useTurnstileStandIn(page)
  let blocked = true
  await page.route(`${TURNSTILE_ORIGIN}/turnstile/v0/api.js*`, (r) =>
    blocked ? r.abort() : r.fallback(),
  )
  await page.goto(reviewFormPath)
  await waitForApp(page)
  await toCheck(page)
  await page.getByRole('button', { name: submit }).click()
  await expect(sendProblem(page)).toContainText(turnstile.unavailable)
  await expect(sendProblem(page)).toBeFocused()
  // Said once, in the box that has focus, with one way to try again and no page reload.
  await expect(page.getByText(turnstile.unavailable)).toHaveCount(1)
  await expect(page.getByRole('button', { name: turnstile.retry })).toHaveCount(1)
  await expectNoAxeViolations(page)

  blocked = false
  await sendProblem(page).getByRole('button', { name: turnstile.retry }).click()
  await expect(sendProblem(page)).toBeHidden()
  await expect(page.getByRole('button', { name: submit })).toBeFocused()
  await page.getByRole('button', { name: submit }).click()
  await expect(page.getByRole('heading', { level: 2, name: fill.sent })).toBeVisible()
})
