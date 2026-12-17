import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import en from '../../i18n/locales/en-GB.json' with { type: 'json' }
import { hasPage } from '../../shared/site-nav'
import { waitForApp } from './helpers'

// The light-hearted cookie note (#366): a small "About cookies" button that grows
// into the note. Every spec meets the button as a first-time visitor would, so the
// route-by-route axe and no-third-party scans cover it too; the axe test below opens it.
const toggle = (page: Page) => page.getByRole('button', { name: en.site.cookie_note.open })
const note = (page: Page) => page.getByRole('region', { name: en.site.cookie_note.title })
const closeButton = (page: Page) =>
  note(page).getByRole('button', { name: en.site.cookie_note.close })
const hideButton = (page: Page) =>
  note(page).getByRole('button', { name: en.site.cookie_note.hide })
const dock = (page: Page) => page.locator('.cookie-note-dock')
const FLAG = 'kinmeet-cookie-note-closed'

/** Waits until the grow or shrink animation has finished. */
async function settled(page: Page) {
  await page.waitForFunction(
    () => document.querySelector('.cookie-note')?.getAnimations({ subtree: true }).length === 0,
  )
}

/**
 * Tabs (or Shift+Tabs) through the page and returns every focused control the note covered
 * (WCAG 2.4.11). Controls inside the note don't count.
 */
async function focusHiddenUnderNote(page: Page, key: 'Tab' | 'Shift+Tab') {
  const hidden: string[] = []
  for (let step = 0; step < 80; step++) {
    await page.keyboard.press(key)
    const result = await page.evaluate(() => {
      const focused = document.activeElement as HTMLElement | null
      if (!focused || focused === document.body) return 'done'
      const cover = document.querySelector('.cookie-note')
      if (!cover || cover.contains(focused)) return 'ok'
      const box = focused.getBoundingClientRect()
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
      return hit && cover.contains(hit) ? focused.outerHTML.slice(0, 80) : 'ok'
    })
    if (result === 'done') break
    if (result !== 'ok') hidden.push(result)
  }
  return hidden
}

async function openNote(page: Page) {
  await page.goto('/')
  await waitForApp(page)
  await toggle(page).click()
  await expect(note(page)).toBeVisible()
}

test.describe('cookie note', () => {
  test('starts as a button that opens the note, and sets no cookie', async ({ page, context }) => {
    await page.goto('/')
    await expect(toggle(page)).toBeVisible()
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false')
    await expect(note(page)).toHaveCount(0)

    await toggle(page).click()
    await expect(note(page)).toContainText(en.site.cookie_note.body)
    await expect(note(page)).toBeFocused()
    // The privacy notice link waits for its page: a draft page has no public link.
    await expect(
      note(page).getByRole('link', { name: en.site.cookie_note.privacy_link }),
    ).toHaveCount(hasPage('/privacy') ? 1 : 0)
    expect(await context.cookies()).toEqual([])
  })

  test('opening it from the top of the page does not scroll the page', async ({ page }) => {
    await page.goto('/')
    await waitForApp(page)
    // A plain click: Playwright's click() would first scroll the button to where it rests.
    await toggle(page).dispatchEvent('click')
    await expect(note(page)).toBeFocused()
    expect(await page.evaluate(() => window.scrollY)).toBe(0)
  })

  test('hiding it, or pressing Escape, shrinks it back to the button', async ({ page }) => {
    await openNote(page)
    await hideButton(page).click()
    await expect(note(page)).toHaveCount(0)
    await expect(toggle(page)).toBeFocused()

    await toggle(page).click()
    await expect(note(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(note(page)).toHaveCount(0)
    await expect(toggle(page)).toBeFocused()
  })

  test('"Fair enough" keeps focus in its place and lasts for the visit, without a cookie', async ({
    page,
    context,
  }) => {
    await openNote(page)
    await closeButton(page).click()
    await expect(note(page)).toHaveCount(0)
    await expect(toggle(page)).toHaveCount(0)
    await expect(dock(page)).toBeFocused()
    expect(await page.evaluate((key) => sessionStorage.getItem(key), FLAG)).toBe('yes')
    expect(await page.evaluate(() => localStorage.length)).toBe(0)

    await page.reload()
    await waitForApp(page)
    await expect(toggle(page)).toHaveCount(0)
    expect(await context.cookies()).toEqual([])
  })

  test('"Fair enough" leaves the page where it was', async ({ page }) => {
    await page.goto('/')
    await waitForApp(page)
    // At the end of the page, where the button rests and the content is only partly in view.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    // Plain clicks: Playwright's click() would first scroll the button to where it rests.
    await toggle(page).dispatchEvent('click')
    await settled(page)
    const before = await page.evaluate(() => window.scrollY)
    await closeButton(page).dispatchEvent('click')
    await expect(note(page)).toHaveCount(0)
    expect(await page.evaluate(() => window.scrollY)).toBe(before)
    await expect(dock(page)).toBeFocused()
    // Tab carries on from the note's place in the page, to the footer, not back to the top.
    await page.keyboard.press('Tab')
    expect(
      await page.evaluate(() =>
        Boolean(document.activeElement?.closest('[role="contentinfo"], footer')),
      ),
    ).toBe(true)
  })

  test('comes back in a new tab, because closing is kept for that tab only', async ({
    page,
    context,
  }) => {
    await openNote(page)
    await closeButton(page).click()
    await expect(toggle(page)).toHaveCount(0)
    // A new tab shares localStorage and cookies with the first, but not sessionStorage.
    const second = await context.newPage()
    await second.goto('/')
    await expect(toggle(second)).toBeVisible()
  })

  test('has no automatically detectable WCAG 2.2 AA failures, closed or open', async ({ page }) => {
    await page.goto('/')
    await waitForApp(page)
    // Where it rests above the footer, so axe can tell what's behind it.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    for (const step of ['closed', 'open']) {
      if (step === 'open') await toggle(page).click()
      // Wait for the grow animation, so colours are checked at their final values.
      await settled(page)
      // Where it rests the page keeps room for the open note, so nothing is behind it.
      if (step === 'open') {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      }
      const results = await new AxeBuilder({ page })
        .include('.cookie-note')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze()
      expect(results.violations, step).toEqual([])
      expect(
        results.incomplete.filter((rule) => rule.id === 'color-contrast'),
        step,
      ).toEqual([])
    }
  })
})

// Phone-sized and desktop-sized windows, without the phone project's touch and pixel density.
for (const viewport of [
  { width: 412, height: 800 },
  { width: 1280, height: 720 },
]) {
  test.describe(`cookie note at ${viewport.width}px wide`, () => {
    test.use({ viewport, isMobile: false, hasTouch: false, deviceScaleFactor: 1 })

    test('rides at the bottom of the window, then rests above the footer without making it bigger', async ({
      page,
    }) => {
      await page.goto('/')
      await waitForApp(page)
      const footer = page.getByRole('contentinfo')
      const footerHeight = async () => (await footer.boundingBox())!.height

      // At the top of the page, it sits at the bottom of the window.
      const floating = (await toggle(page).boundingBox())!
      expect(floating.y + floating.height).toBeLessThanOrEqual(viewport.height)
      expect(floating.y + floating.height).toBeGreaterThan(viewport.height - 80)

      // At the end, it rests in the page above the footer.
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      const resting = (await toggle(page).boundingBox())!
      expect(resting.y + resting.height).toBeLessThanOrEqual((await footer.boundingBox())!.y)

      // The footer keeps its own size, with the button, with the note open, and without either,
      // and closing keeps the page's height: the room the note rests in stays, so nothing moves.
      const pageHeight = () => page.evaluate(() => document.documentElement.scrollHeight)
      const withButton = await footerHeight()
      await toggle(page).click()
      await settled(page)
      const withNote = await footerHeight()
      const pageWithNote = await pageHeight()
      await closeButton(page).click()
      await expect(toggle(page)).toHaveCount(0)
      const without = await footerHeight()
      expect({ withButton, withNote }).toEqual({ withButton: without, withNote: without })
      expect(await pageHeight()).toBe(pageWithNote)
    })

    test('never hides the control that has keyboard focus (WCAG 2.4.11)', async ({ page }) => {
      await page.goto('/')
      await waitForApp(page)
      await expect(toggle(page)).toBeVisible()
      // The note has been measured, so the page knows how much room to leave.
      await expect
        .poll(() =>
          page.evaluate(() =>
            document.documentElement.style.getPropertyValue('--cookie-note-space'),
          ),
        )
        .not.toBe('')
      // This is the check that fails if the scroll-padding fix is removed. Keep both.
      const roomAndHeight = () =>
        page.evaluate(() => [
          parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom),
          document.querySelector<HTMLElement>('.cookie-note')!.getBoundingClientRect().height,
        ])
      const [padding, height] = await roomAndHeight()
      expect(padding).toBeGreaterThan(height)
      // And no control is left under it while tabbing through the page.
      expect(await focusHiddenUnderNote(page, 'Tab')).toEqual([])
    })

    test('with the note open, never hides focus when tabbing back through the page', async ({
      page,
    }) => {
      await page.goto('/')
      await waitForApp(page)
      // A plain click, so the page stays at the top, as for someone who opens it straight away.
      await toggle(page).dispatchEvent('click')
      await expect(note(page)).toBeFocused()
      await settled(page)
      // The open note has been measured, so the page keeps its full height clear.
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) >
              document.querySelector<HTMLElement>('.cookie-note')!.getBoundingClientRect().height,
          ),
        )
        .toBe(true)
      expect(await focusHiddenUnderNote(page, 'Shift+Tab')).toEqual([])
    })

    test('opened where it rests, never covers the end of the page or hides focus', async ({
      page,
    }) => {
      // A role page ends on its Apply link, just above where the button rests.
      await page.goto('/roles/trustee')
      await waitForApp(page)
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      await toggle(page).click()
      await expect(note(page)).toBeFocused()
      await settled(page)
      // The page keeps room for the open note, so at the very end nothing is under it.
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      const cover = (await page.locator('.cookie-note').boundingBox())!
      // The last content shown in the section (on wide screens the Apply link is beside the page).
      const contentEnd = await page.evaluate(() =>
        Math.max(
          ...[...document.querySelectorAll('.ends-on-sand > *')].map(
            (child) => child.getBoundingClientRect().bottom,
          ),
        ),
      )
      expect(contentEnd).toBeLessThanOrEqual(cover.y)
      expect(await focusHiddenUnderNote(page, 'Shift+Tab')).toEqual([])

      // Hiding it again leaves the page where it was: the room stays.
      const where = () =>
        page.evaluate(() => [window.scrollY, document.documentElement.scrollHeight])
      await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight)
        document.getElementById('cookie-note-panel')?.focus({ preventScroll: true })
      })
      const before = await where()
      await page.keyboard.press('Escape')
      await expect(toggle(page)).toBeFocused()
      expect(await where()).toEqual(before)
    })
  })
}

// A short window: 1280 by 1024 at 400% zoom, or a phone held sideways (WCAG 1.4.10).
test.describe('cookie note in a short window', () => {
  test.use({
    viewport: { width: 320, height: 256 },
    isMobile: false,
    hasTouch: false,
    deviceScaleFactor: 1,
  })

  test('stays in the page above the footer, so the open note never covers the page', async ({
    page,
  }) => {
    await page.goto('/')
    await waitForApp(page)
    expect(
      await toggle(page).evaluate((element) => getComputedStyle(element.parentElement!).position),
    ).toBe('static')
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await toggle(page).click()
    await settled(page)
    await expect(hideButton(page)).toBeInViewport()
    expect(await focusHiddenUnderNote(page, 'Shift+Tab')).toEqual([])
  })

  test('takes the last section\'s colour and keeps its room after "Fair enough"', async ({
    page,
  }) => {
    await page.goto('/roles/trustee')
    await waitForApp(page)
    const colours = () =>
      page.evaluate(() => ({
        dock: getComputedStyle(document.querySelector('.cookie-note-dock')!).backgroundColor,
        section: getComputedStyle(document.querySelector('.ends-on-sand')!).backgroundColor,
      }))
    const pageHeight = () => page.evaluate(() => document.documentElement.scrollHeight)
    const { dock, section } = await colours()
    expect(dock).toBe(section)
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await toggle(page).click()
    await settled(page)
    const before = await pageHeight()
    await closeButton(page).click()
    await expect(page.locator('.cookie-note-dock')).toHaveCount(1)
    expect(await pageHeight()).toBe(before)
    expect((await colours()).dock).toBe(section)
  })
})
