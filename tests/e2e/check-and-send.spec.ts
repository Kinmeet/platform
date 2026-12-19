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

  // Change goes to that page, then straight back to the check (B25).
  await second.getByRole('button', { name: `Change your answers: ${words!.title}` }).click()
  await expect(page.getByRole('heading', { level: 2, name: words!.title })).toBeFocused()
  await page.getByLabel(/Anything else/).fill('A made-up answer.\nOn two lines.')
  await page.getByRole('button', { name: fill.review.save_and_check }).click()
  await expect(page.getByRole('heading', { level: 2, name: fill.review.title })).toBeFocused()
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

test('Change on the first page goes straight back to the check, past the pages after it (B25)', async ({
  page,
}) => {
  await open(page)
  await toCheck(page)
  await page
    .getByRole('region', { name: choices!.title })
    .getByRole('button', { name: `Change your answers: ${choices!.title}` })
    .click()
  await expect(page.getByRole('heading', { level: 2, name: choices!.title })).toBeFocused()
  await page.getByRole('button', { name: fill.review.save_and_check }).click()
  await expect(page.getByRole('heading', { level: 2, name: fill.review.title })).toBeFocused()
})

test('the browser’s Back button goes back a step, and leaves only from the first (B28)', async ({
  page,
}) => {
  await open(page)
  await toCheck(page)
  await expect(page).toHaveURL(/[?&]step=2$/)
  await page.goBack()
  await expect(page.getByRole('heading', { level: 2, name: words!.title })).toBeFocused()
  await page.goBack()
  await expect(page.getByRole('heading', { level: 2, name: choices!.title })).toBeFocused()
  // The answers are all still there, and Forward goes on again.
  await expect(page.getByLabel(new RegExp(fill.other))).toHaveValue('Sample Group')
  await page.goForward()
  await expect(page.getByRole('heading', { level: 2, name: words!.title })).toBeFocused()
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`${reviewFormPath}$`))
  // From the first step, Back leaves the form, and the browser asks first.
  const asked: string[] = []
  page.on('dialog', async (dialog) => {
    asked.push(dialog.type())
    await dialog.dismiss()
  })
  await page.goBack({ timeout: 2000 }).catch(() => undefined)
  await expect.poll(() => asked).toEqual(['beforeunload'])
})

test('a reloaded step starts the form from the beginning', async ({ page }) => {
  await useTurnstileStandIn(page)
  await page.goto(`${reviewFormPath}?step=2`)
  await waitForApp(page)
  await expect(page.getByRole('heading', { level: 2, name: choices!.title })).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`${reviewFormPath}$`))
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

  // The retry is slow this time: the button is busy and the wait is said.
  blocked = false
  let release: () => void = () => {}
  const slow = new Promise<void>((resolve) => (release = resolve))
  await page.route(`${TURNSTILE_ORIGIN}/turnstile/v0/api.js*`, async (r) => {
    await slow
    await r.fallback()
  })
  const retry = sendProblem(page).getByRole('button', { name: turnstile.retry })
  await retry.click()
  await expect(retry).toBeDisabled()
  await expect(page.getByRole('status').filter({ hasText: turnstile.retrying })).toHaveCount(1)
  release()
  await expect(sendProblem(page)).toBeHidden()
  await expect(page.getByRole('button', { name: submit })).toBeFocused()
  await expect(page.getByRole('status').filter({ hasText: turnstile.ready })).toHaveCount(1)
  await page.getByRole('button', { name: submit }).click()
  await expect(page.getByRole('heading', { level: 2, name: fill.sent })).toBeVisible()
})

test('reloads a form that changed in place, keeping the answers and saying so', async ({
  page,
}) => {
  let posts = 0
  await page.route('**/api/f/**', (r) => {
    if (r.request().method() !== 'POST') return r.fallback()
    posts += 1
    return posts === 1
      ? r.fulfill({ status: 409, json: { ok: false, error: 'version_changed' } })
      : r.fulfill({ status: 201, json: { ok: true, result: 'received' } })
  })
  await open(page)
  await toCheck(page)
  await page.getByRole('button', { name: submit }).click()
  await expect(sendProblem(page)).toContainText(fill.version_changed)
  await sendProblem(page).getByRole('button', { name: fill.reload }).click()
  // The box goes, focus moves to the step's heading, and the new version is announced.
  await expect(sendProblem(page)).toBeHidden()
  await expect(page.getByRole('heading', { level: 2, name: fill.review.title })).toBeFocused()
  await expect(page.getByTestId('form-notice')).toHaveText(fill.reloaded)
  const first = page.getByRole('region', { name: choices!.title })
  await expect(first.getByRole('definition')).toHaveText(['Sample Group', fill.review.confirmed])
  await page.getByRole('button', { name: submit }).click()
  await expect(page.getByRole('heading', { level: 2, name: fill.sent })).toBeVisible()
})

for (const [what, status, json, words] of [
  ['a problem on our side', 503, { ok: false, error: 'unavailable' }, fill.send_unavailable],
  [
    'answers turned down that no page asks for',
    422,
    { ok: false, error: 'invalid', issues: { nowhere: [{ rule: 'required' }] } },
    fill.send_unavailable,
  ],
  [
    'the form closing while it was filled in',
    409,
    { ok: false, error: 'closed' },
    fill.send_closed,
  ],
] as const) {
  test(`says the answers weren't sent after ${what}`, async ({ page }) => {
    await page.route('**/api/f/**', (r) =>
      r.request().method() === 'POST' ? r.fulfill({ status, json }) : r.fallback(),
    )
    await open(page)
    await toCheck(page)
    await page.getByRole('button', { name: submit }).click()
    await expect(sendProblem(page).locator('p').first()).toHaveText(words)
    await expect(sendProblem(page)).toBeFocused()
    // A form that closed offers somewhere else to go; a problem on our side doesn't (B31).
    await expect(
      sendProblem(page).getByRole('link', { name: fill.next_steps.say_hello }),
    ).toHaveCount(status === 409 ? 1 : 0)
    await expect(sendProblem(page).getByRole('link', { name: fill.next_steps.roles })).toHaveCount(
      status === 409 ? 1 : 0,
    )
    await expect(page.getByRole('heading', { level: 2, name: fill.review.title })).toBeVisible()
  })
}
