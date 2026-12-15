import { expect, test, type Locator } from '@playwright/test'
import en from '../../i18n/locales/en-GB.json' with { type: 'json' }
import { storedFormExample } from '../../shared/routes'
import { groupFormPath } from './group-form'
import { waitForApp } from './helpers'
import { useTurnstileStandIn } from './turnstile'

// Our stylesheets from before Nuxt UI sit in a cascade layer below Tailwind's utilities (#209).
// While they were unlayered, their element rules beat every utility class: a repeating-group
// entry lost its border and padding to `fieldset { border: 0; padding: 0 }`, and every radio
// option label was bold. These read what the browser actually draws.

const style = (locator: Locator, property: string) =>
  locator.evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property)

test('a repeating-group entry keeps its border and padding classes', async ({ page }) => {
  await useTurnstileStandIn(page)
  await page.goto(groupFormPath)
  await waitForApp(page)
  // A group starts with no entries; add one.
  await page.getByRole('button', { name: en.forms.fill.add_entry }).click()
  const entry = page.locator('#entry-guests-0')
  await expect(entry).toBeVisible()
  // `border p-4`: 1px and 16px, not the 0 the old `fieldset` rule set.
  expect(await style(entry, 'border-top-width')).toBe('1px')
  expect(await style(entry, 'padding-top')).toBe('16px')
  // The entry's legend keeps `pe-12 text-sm`, so the remove button can't sit over it.
  const legend = entry.locator(':scope > legend')
  expect(await style(legend, 'padding-inline-end')).toBe('48px')
  expect(await style(legend, 'font-size')).toBe('14px')
})

test('a radio option label keeps Nuxt UI’s weight, not the old bold label rule', async ({
  page,
}) => {
  await useTurnstileStandIn(page)
  await page.goto(storedFormExample)
  await waitForApp(page)
  const yes = page.locator('label').filter({ hasText: /^Yes$/ }).first()
  await expect(yes).toBeVisible()
  expect(Number(await style(yes, 'font-weight'))).toBeLessThan(700)
})

test('the pages built before Nuxt UI keep their own styles', async ({ page }) => {
  await page.goto('/')
  // The display heading still comes from base.css, in its layer.
  const heading = page.getByRole('heading', { level: 1 })
  expect(await style(heading, 'font-family')).toContain('Fredoka')
  expect(parseFloat(await style(heading, 'font-size'))).toBeGreaterThan(32)
})
