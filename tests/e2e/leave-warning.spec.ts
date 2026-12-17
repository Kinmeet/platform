import { expect, test, type Page } from '@playwright/test'
import en from '../../i18n/locales/en-GB.json' with { type: 'json' }
import { sayHello } from '../../shared/forms/seeds/say-hello'
import { trusteeApplication } from '../../shared/forms/seeds/trustee-application'
import { waitForApp, watchPolicy } from './helpers'
import { useTurnstileStandIn } from './turnstile'
import { welshFormPath, welshText } from './welsh-form'

// Leaving a public form with answers typed but not sent asks first (APP-17, #216). A link within
// the site, the application's Cancel link included, asks in the site's own dialog (#373); a
// reload or closing the tab gets the browser's own question. Nothing asks when nothing was typed,
// once the answers are sent, or on an ending. A form's language switch reloads the page, so it
// asks in the dialog first. Answers are made up.
const fill = en.forms.fill
const hello = en.hello

/** The site's own leave dialog. */
const leaveDialog = (page: Page) => page.getByRole('dialog', { name: fill.leave_confirm.title })
const languageDialog = (page: Page) =>
  page.getByRole('dialog', { name: fill.language_confirm.title })

/** Every browser dialog the page opens, answered with `accept` (true leaves, false stays). */
function answerDialogs(page: Page, accept: boolean) {
  const seen: { type: string; message: string }[] = []
  page.on('dialog', async (dialog) => {
    seen.push({ type: dialog.type(), message: dialog.message() })
    await (accept ? dialog.accept() : dialog.dismiss())
  })
  return seen
}

const firstBannerLink = (page: Page) => page.getByRole('banner').getByRole('link').first()

test.describe('say hello', () => {
  test.beforeEach(async ({ page }) => {
    await useTurnstileStandIn(page)
    await page.goto('/say-hello')
    await waitForApp(page)
  })

  test('leaves by a link without asking when nothing was typed', async ({ page }) => {
    const dialogs = answerDialogs(page, false)
    await firstBannerLink(page).click()
    await expect(page).not.toHaveURL(/\/say-hello$/)
    expect(dialogs).toEqual([])
  })

  test('asks before a link leaves typed answers, and stays when told to', async ({ page }) => {
    const dialogs = answerDialogs(page, false)
    // The dialog is the site's first Nuxt UI modal: it must keep to the content security policy.
    const policy = await watchPolicy(page)
    await page.reload()
    await waitForApp(page)
    const name = page.getByLabel(/What should we call you/)
    await name.fill('Test Person')
    await firstBannerLink(page).click()
    const dialog = leaveDialog(page)
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText(fill.leave_confirm.body)
    // Staying is the safe choice, so it has the focus first.
    const stay = dialog.getByRole('button', { name: fill.leave_confirm.stay, exact: true })
    await expect(stay).toBeFocused()
    await stay.click()
    await expect(dialog).toBeHidden()
    // The focus goes back to the link that asked, not to the top of the page (WCAG 2.4.3).
    await expect(firstBannerLink(page)).toBeFocused()
    await expect(page).toHaveURL(/\/say-hello$/)
    await expect(name).toHaveValue('Test Person')
    expect(dialogs).toEqual([])
    expect(policy.cspViolations, 'content security policy violations').toEqual([])
    expect(policy.pageErrors, 'script errors').toEqual([])
  })

  test('leaves the browser Back button, pressed while the question is open, to the browser', async ({
    page,
  }) => {
    // A form page is always its own page load (#20), so Back from it leaves the document and the
    // browser asks its own question. Our dialog must not answer for it or open a second time.
    await page.goto('/')
    await waitForApp(page)
    await page.getByRole('banner').getByRole('link', { name: en.site.nav.say_hello }).click()
    await expect(page).toHaveURL(/\/say-hello$/)
    await waitForApp(page)
    const dialogs = answerDialogs(page, false)
    const name = page.getByLabel(/What should we call you/)
    await name.fill('Test Person')
    await firstBannerLink(page).click()
    await expect(leaveDialog(page)).toBeVisible()
    await page.goBack({ timeout: 2000 }).catch(() => undefined)
    await expect.poll(() => dialogs.map((d) => d.type)).toEqual(['beforeunload'])
    await expect(page).toHaveURL(/\/say-hello$/)
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await leaveDialog(page)
      .getByRole('button', { name: fill.leave_confirm.stay, exact: true })
      .click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(name).toHaveValue('Test Person')
  })

  test('stays when the dialog is closed with Escape, by keyboard alone', async ({ page }) => {
    const name = page.getByLabel(/What should we call you/)
    await name.fill('Test Person')
    await firstBannerLink(page).focus()
    await page.keyboard.press('Enter')
    await expect(leaveDialog(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(leaveDialog(page)).toBeHidden()
    await expect(firstBannerLink(page)).toBeFocused()
    await expect(page).toHaveURL(/\/say-hello$/)
    await expect(name).toHaveValue('Test Person')
  })

  test('leaves when told to, and the new page load does not ask again', async ({ page }) => {
    const dialogs = answerDialogs(page, true)
    await page.getByLabel(/What should we call you/).fill('Test Person')
    await firstBannerLink(page).click()
    await leaveDialog(page).getByRole('button', { name: fill.leave_confirm.leave }).click()
    await expect(page).not.toHaveURL(/\/say-hello$/)
    await page.waitForLoadState('load')
    expect(dialogs).toEqual([])
  })

  test('has the browser ask before a reload loses typed answers', async ({ page }) => {
    const dialogs = answerDialogs(page, true)
    await page.getByLabel(/What should we call you/).fill('Test Person')
    await page.reload()
    await waitForApp(page)
    expect(dialogs.map((d) => d.type)).toEqual(['beforeunload'])
  })

  test('asks again after "Send another message", once something new is typed', async ({ page }) => {
    await page.route('**/api/f/hello', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      await route.fulfill({ status: 201, json: { ok: true, result: 'received' } })
    })
    const dialogs = answerDialogs(page, true)
    await page.getByLabel(/What should we call you/).fill('Test Organiser')
    await page.getByLabel(/Email address/).fill('test.organiser@example.com')
    await page.getByLabel(/Your message/).fill('A made-up message for testing.')
    await page.getByRole('button', { name: sayHello.presentation!.submitLabel! }).click()
    await expect(page.getByRole('heading', { level: 2, name: hello.sent.title })).toBeVisible()
    await page.getByRole('button', { name: hello.sent.again }).click()
    await page.getByLabel(/Your message/).fill('Another made-up message.')
    await page.reload()
    await waitForApp(page)
    expect(dialogs.map((d) => d.type)).toEqual(['beforeunload'])
  })

  test('does not ask on a reload once the answers are cleared again', async ({ page }) => {
    const dialogs = answerDialogs(page, true)
    const name = page.getByLabel(/What should we call you/)
    await name.fill('Test Person')
    await name.fill('')
    await page.reload()
    await waitForApp(page)
    expect(dialogs).toEqual([])
  })
})

test.describe('the trustee application', () => {
  test.beforeEach(async ({ page }) => {
    await useTurnstileStandIn(page)
    await page.goto('/roles/trustee/apply')
    await waitForApp(page)
  })

  async function answerTheChecks(page: Page, over18: 'yes' | 'no') {
    await page
      .getByRole('group', { name: /18 or over/ })
      .getByLabel(over18 === 'yes' ? fill.yes : fill.no)
      .check()
    await page
      .getByRole('group', { name: /connected to anyone/ })
      .getByLabel('No', { exact: true })
      .check()
    await page.getByRole('checkbox').check()
  }

  test('Cancel leaves straight away when nothing was filled in', async ({ page }) => {
    const dialogs = answerDialogs(page, false)
    await page.getByRole('link', { name: en.site.leave }).click()
    await expect(page).toHaveURL(/\/roles\/trustee$/)
    await expect(leaveDialog(page)).toHaveCount(0)
    expect(dialogs).toEqual([])
  })

  test('Cancel asks first once something is filled in, then leaves on a yes', async ({ page }) => {
    const dialogs = answerDialogs(page, false)
    await answerTheChecks(page, 'yes')
    await page.getByRole('link', { name: en.site.leave }).click()
    const dialog = leaveDialog(page)
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: fill.leave_confirm.stay, exact: true }).click()
    await expect(page).toHaveURL(/\/roles\/trustee\/apply$/)
    await expect(page.getByRole('checkbox')).toBeChecked()
    await page.getByRole('link', { name: en.site.leave }).click()
    await dialog.getByRole('button', { name: fill.leave_confirm.leave }).click()
    await expect(page).toHaveURL(/\/roles\/trustee$/)
    await page.waitForLoadState('load')
    expect(dialogs).toEqual([])
  })

  test('still asks on a reload after the Cancel link is opened in a new tab', async ({ page }) => {
    const dialogs = answerDialogs(page, true)
    await answerTheChecks(page, 'yes')
    const opened = page.context().waitForEvent('page')
    await page.getByRole('link', { name: en.site.leave }).click({ modifiers: ['ControlOrMeta'] })
    await (await opened).close()
    await expect(page).toHaveURL(/\/roles\/trustee\/apply$/)
    await page.reload()
    await waitForApp(page)
    expect(dialogs.map((d) => d.type)).toEqual(['beforeunload'])
  })

  test('does not ask on a reload from an ending', async ({ page }) => {
    const dialogs = answerDialogs(page, true)
    await answerTheChecks(page, 'no')
    await page.getByRole('button', { name: fill.continue }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      trusteeApplication.endings![0]!.title,
    )
    await page.reload()
    await waitForApp(page)
    expect(dialogs).toEqual([])
  })

  test('does not ask once the answers are sent', async ({ page }) => {
    await page.route('**/api/f/trustee', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      await route.fulfill({ status: 201, json: { ok: true, result: 'received' } })
    })
    const dialogs = answerDialogs(page, true)
    await answerTheChecks(page, 'yes')
    await page.getByRole('button', { name: fill.continue }).click()
    await page.getByLabel(/What should we call you/).fill('Test Applicant')
    await page.getByLabel(/Your email address/).fill('test.applicant@example.org')
    await page.getByRole('button', { name: fill.continue }).click()
    await page.getByLabel(/Why would you like/).fill('A made-up reason for a test.')
    // The application is checked before it is sent (#310, #312).
    await page.getByRole('button', { name: fill.continue }).click()
    await expect(page.getByRole('heading', { name: fill.review.title })).toBeVisible()
    await page.getByRole('button', { name: trusteeApplication.presentation!.submitLabel! }).click()
    await expect(page.getByRole('heading', { level: 1, name: en.apply.sent.title })).toBeVisible()
    // Neither our dialog nor the browser's question once the answers are sent.
    await page.locator('#main').getByRole('link', { name: en.apply.sent.back_to_roles }).click()
    await expect(page).toHaveURL(/\/roles$/)
    await expect(leaveDialog(page)).toHaveCount(0)
    expect(dialogs).toEqual([])
  })
})

test.describe('a form in two languages', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(welshFormPath)
    await waitForApp(page)
  })

  const answer = (page: Page) =>
    page.getByRole('group', { name: /Will you come/ }).getByLabel(fill.yes)
  const cymraeg = (page: Page) => page.getByRole('link', { name: 'Cymraeg' })

  test('asks in our words before the language switch drops answers, and stays when told to', async ({
    page,
  }) => {
    const dialogs = answerDialogs(page, false)
    await answer(page).check()
    await cymraeg(page).click()
    const dialog = languageDialog(page)
    await expect(dialog).toContainText(fill.language_confirm.body)
    await dialog.getByRole('button', { name: fill.language_confirm.stay, exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(cymraeg(page)).toBeFocused()
    await expect(page).toHaveURL(new RegExp(`${welshFormPath}$`))
    await expect(answer(page)).toBeChecked()
    expect(dialogs).toEqual([])
  })

  test('leaves a language switch opened in a new tab alone', async ({ page }) => {
    const dialogs = answerDialogs(page, false)
    await answer(page).check()
    const opened = page.context().waitForEvent('page')
    await cymraeg(page).click({ modifiers: ['ControlOrMeta'] })
    await (await opened).close()
    await expect(languageDialog(page)).toHaveCount(0)
    await expect(page).toHaveURL(new RegExp(`${welshFormPath}$`))
    await expect(answer(page)).toBeChecked()
    expect(dialogs).toEqual([])
  })

  test('switches when told to, and the reload does not ask again', async ({ page }) => {
    const dialogs = answerDialogs(page, true)
    await answer(page).check()
    await cymraeg(page).click()
    await languageDialog(page).getByRole('button', { name: fill.language_confirm.leave }).click()
    await expect(page).toHaveURL(/\?lang=cy$/)
    await waitForApp(page)
    await expect(page.getByText(welshText.question)).toBeVisible()
    expect(dialogs).toEqual([])
  })

  test('switches without asking when nothing was chosen', async ({ page }) => {
    const dialogs = answerDialogs(page, false)
    await cymraeg(page).click()
    await expect(page).toHaveURL(/\?lang=cy$/)
    expect(dialogs).toEqual([])
  })
})
