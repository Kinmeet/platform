import { expect, test, type Page } from '@playwright/test'
import { storedFormExample } from '../../shared/routes'
import { waitForApp } from './helpers'

// Type sizes on the public forms (#283): an all-ages audience, many reading on a phone outdoors.
// A question outranks its answers, hints and typed text are at least 15px (16px for typed text,
// below which iOS zooms in on focus), the buttons are body size or more, and the page title
// outranks everything else.

/** The computed font size in px and weight of the first element matching a selector. */
async function type(page: Page, selector: string) {
  return page
    .locator(selector)
    .first()
    .evaluate((element) => {
      const style = getComputedStyle(element)
      return { size: parseFloat(style.fontSize), weight: Number(style.fontWeight) }
    })
}

/** The smallest computed font size of every element matching a selector. */
async function smallest(page: Page, selector: string) {
  const sizes = await page
    .locator(selector)
    .evaluateAll((elements) => elements.map((e) => parseFloat(getComputedStyle(e).fontSize)))
  expect(sizes.length, selector).toBeGreaterThan(0)
  return Math.min(...sizes)
}

// Every place a person types. Below 16px, iOS Safari zooms in on focus.
const typed = 'form input:not([type=hidden]):not([type=checkbox]):not([type=radio]), form textarea'

// The desktop and mobile projects both run these.
test('say hello: labels, hints, inputs and the button are readable sizes', async ({ page }) => {
  await page.goto('/say-hello')
  await waitForApp(page)
  const title = await type(page, 'h1')
  const label = await type(page, 'form label')
  const button = await type(page, 'form button[type="submit"]')
  expect(label.size).toBeGreaterThanOrEqual(16)
  expect(label.weight).toBeGreaterThanOrEqual(600)
  expect(await smallest(page, 'form [id$="-description"]')).toBeGreaterThanOrEqual(15)
  expect(await smallest(page, typed)).toBeGreaterThanOrEqual(16)
  expect(button.size).toBeGreaterThanOrEqual(16)
  // The display scale (#283: at least text-3xl), well above the form's own heading.
  expect(title.size).toBeGreaterThanOrEqual(30)
  expect(title.size).toBeGreaterThan((await type(page, 'form h2, main h2')).size)
})

test('a stored form: a question outranks its answers', async ({ page }) => {
  await page.goto(storedFormExample)
  await waitForApp(page)
  const question = await type(page, 'form fieldset legend')
  const option = await type(page, 'form [role="radiogroup"] label')
  const button = await type(page, 'form button[type="submit"]')
  const title = await type(page, 'h1')
  expect(question.size).toBeGreaterThanOrEqual(16)
  expect(question.weight).toBeGreaterThanOrEqual(600)
  expect(question.size).toBeGreaterThanOrEqual(option.size)
  expect(
    await smallest(page, 'form [id$="-description"], form [id$="-hint"]'),
  ).toBeGreaterThanOrEqual(15)
  expect(button.size).toBeGreaterThanOrEqual(16)
  expect(title.size).toBeGreaterThanOrEqual(30)
})

// A consent box's statement is a sentence to read, in regular weight as before the forms port,
// while a radio answer is a short, bold tile (forms-look differences, #369).
test('a stored form: the consent statement is regular weight, the answers bold', async ({
  page,
}) => {
  await page.goto(storedFormExample)
  await waitForApp(page)
  const statement = await page
    .getByRole('checkbox')
    .first()
    .evaluate((box) => {
      const label = box.closest('[data-slot="root"]')?.querySelector('[data-slot="label"]')
      return Number(getComputedStyle(label ?? box).fontWeight)
    })
  const option = await type(page, 'form [role="radiogroup"] label')
  expect(statement).toBe(400)
  expect(option.weight).toBeGreaterThanOrEqual(600)
})
