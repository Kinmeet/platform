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

// The desktop and mobile projects both run these.
test('say hello: labels, hints, inputs and the button are readable sizes', async ({ page }) => {
  await page.goto('/say-hello')
  await waitForApp(page)
  const title = await type(page, 'h1')
  const label = await type(page, 'form label')
  const hint = await type(page, 'form [id$="-description"]')
  const input = await type(page, 'form input[type="text"]')
  const button = await type(page, 'form button[type="submit"]')
  expect(label.size).toBeGreaterThanOrEqual(16)
  expect(label.weight).toBeGreaterThanOrEqual(600)
  expect(hint.size).toBeGreaterThanOrEqual(15)
  expect(input.size).toBeGreaterThanOrEqual(16)
  expect(button.size).toBeGreaterThanOrEqual(16)
  expect(title.size).toBeGreaterThan(label.size * 1.5)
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
  expect(button.size).toBeGreaterThanOrEqual(16)
  expect(title.size).toBeGreaterThan(question.size * 1.5)
})
