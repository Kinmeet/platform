import { expect, test, type Locator, type Page } from '@playwright/test'
import en from '../../i18n/locales/en-GB.json' with { type: 'json' }
import { sayHello } from '../../shared/forms/seeds/say-hello'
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

test('the error page keeps its patch from components.css', async ({ page }) => {
  await page.goto('/no-such-page-here')
  // `.patch` padding (--space-5) and its 3px bark outline; no utility sets either.
  const patch = page.locator('.error-page__patch')
  await expect(patch).toBeVisible()
  expect(parseFloat(await style(patch, 'padding-top'))).toBeGreaterThan(16)
  expect(await style(patch, 'border-top-width')).toBe('3px')
})

// The site's one focus ring (focus.css, unlayered): 3px solid bark, outside the element. Nuxt UI's controls
// carry `focus-visible:outline-3 outline-primary/25`, so the ring has to sit above the utilities
// layer, not in `legacy`, or every form control gets a 1.5:1 green ring instead (#266).
const BARK = 'rgb(59, 54, 48)'

/** Presses Tab until `target` has keyboard focus, as a keyboard user would reach it. */
async function tabTo(page: Page, target: Locator) {
  for (let presses = 0; presses < 80; presses++) {
    await page.keyboard.press('Tab')
    if (await target.evaluate((element) => element === document.activeElement)) return
  }
  throw new Error('Tab never reached the control')
}

/** Nuxt UI transitions colours, so the ring is read once it has settled. */
async function expectSiteFocusRing(target: Locator) {
  await expect
    .poll(async () =>
      target.evaluate((element) => {
        const computed = getComputedStyle(element)
        return [computed.outlineStyle, computed.outlineWidth, computed.outlineColor].join(' ')
      }),
    )
    .toBe(`solid 3px ${BARK}`)
}

test('say hello’s text input and Send button keep the site’s focus ring', async ({ page }) => {
  await useTurnstileStandIn(page)
  await page.goto('/say-hello')
  await waitForApp(page)
  const input = page.getByRole('textbox').first()
  await tabTo(page, input)
  await expectSiteFocusRing(input)
  const send = page.getByRole('button', { name: sayHello.presentation!.submitLabel! })
  await tabTo(page, send)
  await expectSiteFocusRing(send)
})

// Choices are tiles (app.config.ts, #283), as the site's choices were before the forms engine: the
// one ring goes round the whole tile, and the small radio inside it draws none, so there are never
// two rings.
test('a radio on a stored form rings its whole tile with the site’s focus ring', async ({
  page,
}) => {
  await useTurnstileStandIn(page)
  await page.goto(storedFormExample)
  await waitForApp(page)
  const radio = page.getByRole('radio').first()
  await tabTo(page, radio)
  const tile = radio.locator('xpath=ancestor::label[@data-slot="item"][1]')
  await expectSiteFocusRing(tile)
  expect(await style(tile, 'outline-offset')).toBe('3px')
  expect(await style(radio, 'outline-style')).toBe('none')
})

test('a tick box on a stored form rings its whole tile with the site’s focus ring', async ({
  page,
}) => {
  await useTurnstileStandIn(page)
  await page.goto(storedFormExample)
  await waitForApp(page)
  const tick = page.getByRole('checkbox').first()
  await tabTo(page, tick)
  const tile = tick.locator('xpath=ancestor::label[@data-slot="root"][1]')
  await expectSiteFocusRing(tile)
  expect(await style(tile, 'outline-offset')).toBe('3px')
  expect(await style(tick, 'outline-style')).toBe('none')
})

// Notices are drawn as patches by the `alert` override in app.config.ts (#368). This checks that
// the override beats Nuxt UI's own subtle alert (a faint tint and an inset ring) in the browser,
// on a notice anyone can reach: the sign-in page's Kinmeet mail problem.
test('an error notice is a patch: a 3px error outline on its tint, with bark words', async ({
  page,
}) => {
  await page.goto('/sign-in?problem=no_role')
  const notice = page.locator('[data-slot="root"]').filter({ hasText: en.signIn.problem.no_role })
  await expect(notice).toBeVisible()
  const token = (name: string) =>
    page.evaluate((n) => {
      // Resolve a token to the browser's own rgb() form, as getComputedStyle gives it.
      const probe = document.createElement('span')
      probe.style.color = `var(--colour-${n})`
      document.body.append(probe)
      const value = getComputedStyle(probe).color
      probe.remove()
      return value
    }, name)
  expect(await style(notice, 'border-top-width')).toBe('3px')
  expect(await style(notice, 'border-top-color')).toBe(await token('error-base'))
  expect(await style(notice, 'background-color')).toBe(await token('error-tint'))
  expect(await style(notice, 'color')).toBe(await token('text'))
  // No inset ring left over from Nuxt UI's own subtle alert: `ring-0` leaves Tailwind's ring
  // shadows in place, but every one of them 0px wide.
  expect(await style(notice, 'box-shadow')).not.toMatch(/[1-9][\d.]*px/)
})
