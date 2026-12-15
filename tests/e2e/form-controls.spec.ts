import { expect, test, type Locator, type Page } from '@playwright/test'
import { sayHello } from '../../shared/forms/seeds/say-hello'
import { storedFormExample } from '../../shared/routes'
import { waitForApp } from './helpers'
import { useTurnstileStandIn } from './turnstile'

// Nuxt UI's controls in the site's own look (app.config.ts, reset.css, #283). Robin measured the
// form pages after #266: legends smaller than their options, 14px hints, inputs and buttons, and
// every Nuxt UI button and radio still wearing the browser's grey bevelled border. These read what
// the browser actually draws, on desktop and on a phone (both Playwright projects run this file).

type Style = Record<string, string>

const styleOf = (locator: Locator): Promise<Style> =>
  locator.evaluate((element) => {
    const computed = getComputedStyle(element)
    const style: Style = {}
    for (const name of computed) style[name] = computed.getPropertyValue(name)
    return style
  })

const px = (value: string | undefined) => parseFloat(value ?? '')

// Colours from tokens.css, as the browser reports them.
const BARK = 'rgb(59, 54, 48)'
const ERROR = 'rgb(168, 56, 15)'
const SUNWARM = 'rgb(232, 161, 61)'
const WHITE = 'rgb(255, 255, 255)'
// What a bare <button> gets from the browser when nothing resets it.
const BROWSER_BUTTON_FILL = 'rgb(239, 239, 239)'

async function open(page: Page, path: string) {
  await useTurnstileStandIn(page)
  await page.goto(path)
  await waitForApp(page)
}

test.describe('say hello', () => {
  test.beforeEach(async ({ page }) => open(page, '/say-hello'))

  test('labels, hints and fields are at reading size', async ({ page }) => {
    const label = await styleOf(page.locator('main [data-slot="label"]').first())
    expect(px(label['font-size'])).toBeGreaterThanOrEqual(16)
    expect(Number(label['font-weight'])).toBeGreaterThanOrEqual(600)

    // The site's --text-small, 15px.
    const help = await styleOf(page.locator('main [data-slot="help"]').first())
    expect(px(help['font-size'])).toBeGreaterThanOrEqual(15)

    // 16px or more, so iOS Safari doesn't zoom in on focus.
    for (const field of [page.getByRole('textbox').first(), page.locator('main textarea')]) {
      expect(px((await styleOf(field))['font-size'])).toBeGreaterThanOrEqual(16)
    }
  })

  test('a text field is white, 52px tall, with a 3px bark outline and 14px corners', async ({
    page,
  }) => {
    const field = await styleOf(page.getByRole('textbox').first())
    expect(field['background-color']).toBe(WHITE)
    expect(px(field['height'])).toBeGreaterThanOrEqual(52)
    expect(field['border-top-left-radius']).toBe('14px')
    // Nuxt UI draws the outline as an inset ring (a box shadow), not a border.
    expect(field['box-shadow']).toContain(`${BARK} 0px 0px 0px 3px inset`)
  })

  test('a field with an error gets a thicker outline in the error colour', async ({ page }) => {
    await page.getByRole('button', { name: sayHello.presentation!.submitLabel! }).click()
    const field = page.getByRole('textbox').first()
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    // Not colour alone: 4px against the 3px outline (the old `.input[aria-invalid]`).
    await expect
      .poll(async () => (await styleOf(field))['box-shadow'])
      .toContain(`${ERROR} 0px 0px 0px 4px inset`)
  })

  test('Send is the site’s sunwarm pill button, not a grey browser button', async ({ page }) => {
    const send = page.getByRole('button', { name: sayHello.presentation!.submitLabel! })
    const style = await styleOf(send)
    expect(style['background-color']).toBe(SUNWARM)
    expect(style['color']).toBe(BARK)
    expect(style['font-family']).toContain('Fredoka')
    expect(px(style['font-size'])).toBeGreaterThanOrEqual(16)
    expect(px(style['height'])).toBeGreaterThanOrEqual(52)
    for (const side of ['top', 'right', 'bottom', 'left']) {
      expect(style[`border-${side}-width`]).toBe('3px')
      expect(style[`border-${side}-style`]).toBe('solid')
      expect(style[`border-${side}-color`]).toBe(BARK)
    }
    // A pill: the corner is at least half the height.
    expect(px(style['border-top-left-radius'])).toBeGreaterThanOrEqual(px(style['height']) / 2)
    // The hard offset shadow (--shadow-button).
    expect(style['box-shadow']).toContain(`${BARK} 4px 4px 0px 0px`)
  })
})

test.describe('a stored form with choices', () => {
  test.beforeEach(async ({ page }) => open(page, storedFormExample))

  test('a question’s legend outranks its options', async ({ page }) => {
    const fieldset = page
      .locator('main fieldset')
      .filter({ has: page.getByRole('radio') })
      .first()
    const legend = await styleOf(fieldset.locator('legend').first())
    const option = await styleOf(fieldset.locator('[data-slot="label"]').first())
    expect(px(legend['font-size'])).toBeGreaterThanOrEqual(16)
    expect(px(legend['font-size'])).toBeGreaterThan(px(option['font-size']))
  })

  test('each option is a tile with a 3px bark outline, and the options stand apart', async ({
    page,
  }) => {
    const fieldset = page
      .locator('main fieldset')
      .filter({ has: page.getByRole('radio') })
      .first()
    const tiles = fieldset.locator('label[data-slot="item"]')
    expect(await tiles.count()).toBeGreaterThanOrEqual(2)
    const tile = await styleOf(tiles.first())
    expect(tile['border-top-width']).toBe('3px')
    expect(tile['border-top-color']).toBe(BARK)
    expect(tile['border-top-left-radius']).toBe('14px')
    expect(tile['background-color']).toBe(WHITE)
    expect(px(tile['height'])).toBeGreaterThanOrEqual(44)

    // Yes and No are separate boxes with a clear gap, so neither circle sits by the other's word.
    const [first, second] = [await tiles.nth(0).boundingBox(), await tiles.nth(1).boundingBox()]
    const gap =
      Math.abs(second!.y - first!.y) < 1
        ? second!.x - (first!.x + first!.width)
        : second!.y - (first!.y + first!.height)
    expect(gap).toBeGreaterThanOrEqual(8)
  })

  test('radio dots and tick boxes have no browser border or grey fill', async ({ page }) => {
    for (const control of [page.getByRole('radio').first(), page.getByRole('checkbox').first()]) {
      const style = await styleOf(control)
      expect(style['border-top-width']).toBe('0px')
      expect(style['background-color']).not.toBe(BROWSER_BUTTON_FILL)
      expect(px(style['width'])).toBeGreaterThanOrEqual(24)
    }
  })

  test('Continue is the site’s pill button at body size or larger', async ({ page }) => {
    const style = await styleOf(page.locator('main button[type="submit"]'))
    expect(style['background-color']).toBe(SUNWARM)
    expect(style['border-top-width']).toBe('3px')
    expect(style['font-family']).toContain('Fredoka')
    expect(px(style['font-size'])).toBeGreaterThanOrEqual(16)
  })
})
