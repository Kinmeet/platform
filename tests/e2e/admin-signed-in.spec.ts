import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { accessRoutes } from '../../shared/routes'
import { watchPage, type PageProblems } from './helpers'
import { SESSION_VALUE } from './signed-in'

// The admin pages as a signed-in secretary sees them (#192), on the second Worker that
// playwright.config.ts starts with made-up sign-in settings and a seeded session. The same
// WCAG 2.2 AA scan as the public pages, colour contrast included (which the component tests
// can't check without layout), on each page and on the states reviewers asked about. Nothing
// may load from another origin, break the content security policy or throw.
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
const FORM = '/admin/forms/00000000-0000-4000-8000-0000000f0001'

let problems: PageProblems

test.beforeEach(async ({ page, context, baseURL }) => {
  // Sent as a header: the browser won't store a __Host- (Secure) cookie for a plain-http local
  // address, and the Worker reads only the cookie header. Other origins are blocked below.
  await context.setExtraHTTPHeaders({ Cookie: `__Host-kinmeet_session=${SESSION_VALUE}` })
  const own = new URL(baseURL!).origin
  problems = await watchPage(page, new Set([own]), own)
})

test.afterEach(() => {
  expect.soft(problems.thirdPartyRequests, 'requests to other origins').toEqual([])
  expect.soft(problems.cspViolations, 'content security policy violations').toEqual([])
  expect.soft(problems.pageErrors, 'script errors').toEqual([])
})

async function open(page: Page, path: string) {
  const response = await page.goto(path, { waitUntil: 'networkidle' })
  // Signed in, so the page itself, not a refusal or the way to sign in.
  expect(response?.status()).toBe(200)
  expect(new URL(page.url()).pathname).toBe(path)
  await expect(page.locator('h1')).toBeVisible()
}

async function expectNoAxeFailures(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  const failures = results.violations.map((violation) => ({
    rule: violation.id,
    impact: violation.impact,
    help: violation.help,
    targets: violation.nodes.map((node) => node.target.join(' ')),
  }))
  expect(failures).toEqual([])
}

// Every admin page in accessRoutes, so a new one is scanned signed in as soon as it is listed.
for (const path of accessRoutes) {
  test(`${path} has no automatically detectable WCAG 2.2 AA failures when signed in`, async ({
    page,
  }) => {
    await open(page, path)
    await expectNoAxeFailures(page)
  })
}

test('each tab of the builder passes the scan', async ({ page }) => {
  await open(page, FORM)
  for (const tab of ['Settings', 'Languages', 'Preview', 'Publish']) {
    await page.getByRole('tab', { name: tab }).click()
    await expect(page.getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true')
    // Colours change with a short transition; scan the settled page, not a frame halfway.
    await page.waitForFunction(() => document.getAnimations().length === 0)
    await expectNoAxeFailures(page)
  }
})

test('a response, and the check before deleting it, pass the scan', async ({ page }) => {
  await open(page, `${FORM}/responses`)
  await page.locator('.forms-responses__list button').first().click()
  await expect(page.locator('#response-heading')).toBeFocused()
  await expect(page.getByText('Test Applicant')).toBeVisible()
  await expectNoAxeFailures(page)

  await page.getByRole('button', { name: 'Delete now' }).click()
  await expect(page.getByText("It can't be undone.")).toBeFocused()
  await expectNoAxeFailures(page)
})
