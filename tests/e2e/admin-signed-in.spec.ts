import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page, type Response } from '@playwright/test'
import { accessRoutes } from '../../shared/routes'
import { watchPage, type PageProblems } from './helpers'
import {
  DRAFT_FORM,
  NO_JS_SIGN_OUT_SESSION_VALUE,
  SESSION_VALUE,
  SIGN_OUT_SESSION_VALUE,
} from './signed-in'

// The admin pages as a signed-in secretary sees them (#192), on the second Worker that
// playwright.config.ts starts with made-up sign-in settings and a seeded session. The same
// WCAG 2.2 AA scan as the public pages, colour contrast included (which the component tests
// can't check without layout), on each page and on the states reviewers asked about. Nothing
// may load from another origin, break the content security policy or throw.
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
const FORM = '/admin/forms/00000000-0000-4000-8000-0000000f0001'
const DRAFT = `/admin/forms/${DRAFT_FORM}`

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

test('The directory shows active colleagues by community name, role and group only (#234)', async ({
  page,
}) => {
  await open(page, '/admin')
  // The page's own links, not the sidebar's, which names the same areas.
  await page.getByRole('main').getByRole('link', { name: 'Directory' }).click()
  await expect(page).toHaveURL((url) => url.pathname === '/admin/directory')
  const table = page.getByRole('table')
  await expect(table.getByRole('rowheader', { name: 'Test Ash' })).toBeVisible()
  await expect(table.getByRole('rowheader', { name: 'Test Birch' })).toBeVisible()
  // The role comes from the team that Sample Group sits inside.
  await expect(table.getByText('Central team').first()).toBeVisible()
  await expect(table.getByRole('link', { name: 'Sample Group (manager)' })).toBeVisible()
  // Suspended people are left out, and no sign-in address is ever shown.
  await expect(page.getByText('Test Suspended')).toHaveCount(0)
  await expect(page.locator('main')).not.toContainText('@')
  await expectNoAxeFailures(page)

  await page.getByRole('main').getByRole('link', { name: 'Groups and teams' }).click()
  await expect(page).toHaveURL((url) => url.pathname === '/admin/directory/groups')
  const sample = page.getByRole('region', { name: /Sample Group/ })
  await expect(sample.getByRole('link', { name: 'All group volunteers' })).toBeVisible()
  await expect(sample.getByText('Test Ash')).toBeVisible()
  await expect(sample.getByText('Test Birch')).toBeVisible()
  const team = page.getByRole('region', { name: /All group volunteers/ })
  await expect(team.getByRole('link', { name: 'Sample Group' })).toBeVisible()
  await expectNoAxeFailures(page)
})

test('the dashboard sidebar names the areas, and on a phone it opens from the top bar', async ({
  page,
}) => {
  await open(page, '/admin/people')
  const menu = page.getByRole('navigation', { name: 'Admin areas' })
  await expect(menu.getByRole('link', { name: 'People' })).toHaveAttribute('aria-current', 'page')
  await expect(menu.getByRole('link', { name: 'Applications' })).toBeVisible()
  // No general forms entry: forms are reached through their area (the founder's ruling).
  await expect(menu.locator('a[href="/admin/forms"]')).toHaveCount(0)
  // The trail leads back to the overview.
  const trail = page.getByRole('navigation', { name: 'You are here' })
  await expect(trail.getByRole('link', { name: 'Overview' })).toHaveAttribute('href', '/admin')

  // A phone: the sidebar is hidden, the menu button opens it, and nothing scrolls sideways.
  await page.setViewportSize({ width: 320, height: 640 })
  await expect(menu).toBeHidden()
  await page.getByRole('button', { name: 'Open the admin menu' }).click()
  const dialog = page.getByRole('dialog', { name: 'Admin areas' })
  await expect(dialog.getByRole('link', { name: 'Directory' })).toBeVisible()
  await expectNoAxeFailures(page)
  await dialog.getByRole('link', { name: 'Directory' }).click()
  await expect(page).toHaveURL((url) => url.pathname === '/admin/directory')
  await expect(dialog).toBeHidden()
  // Focus goes to the new page's heading, not back to the menu button (Robin, #372).
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  // The page scrolls inside the dashboard's panel, so that is what must not scroll sideways
  // (Kit, #372); a wide table scrolls in its own box instead.
  const panel = page.locator('[data-slot="body"]:has(> main#main)')
  const { scrollWidth, clientWidth } = await panel.evaluate((body) => ({
    scrollWidth: body.scrollWidth,
    clientWidth: body.clientWidth,
  }))
  expect(clientWidth).toBeGreaterThan(0)
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth)
})

test('the sidebar keeps its names when narrowed, and moving page puts focus on its heading', async ({
  page,
}) => {
  await open(page, '/admin')
  await page.getByRole('button', { name: 'Show the menu as icons only' }).click()
  const menu = page.getByRole('navigation', { name: 'Admin areas' })
  // Narrowed to icons, every link still has its name (Robin, #372).
  const people = menu.getByRole('link', { name: 'People', exact: true })
  await expect(people).toBeVisible()
  await expectNoAxeFailures(page)
  // Following a sidebar link reads out the new page: focus moves to its heading.
  await people.click()
  await expect(page).toHaveURL((url) => url.pathname === '/admin/people')
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  await expect(menu.getByRole('link', { name: 'People', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  )
})

test('Sign out ends the session and leaves the admin screens', async ({ page, context }) => {
  // Its own session, so ending it leaves the other tests signed in.
  await context.setExtraHTTPHeaders({ Cookie: `__Host-kinmeet_session=${SIGN_OUT_SESSION_VALUE}` })
  await open(page, '/admin')
  await expect(page.getByText('Signed in as Test Organiser')).toBeVisible()
  await expectNoAxeFailures(page)

  const signedOut = page.waitForResponse('**/api/auth/sign-out')
  await page.getByRole('button', { name: 'Sign out' }).click()
  const response = await signedOut
  expect(response.status()).toBe(200)
  await expectCookieCleared(response)
  await expect(page).toHaveURL((url) => url.pathname === '/')
  await expectSignInNeeded(page)
})

test.describe('with JavaScript off', () => {
  test.use({ javaScriptEnabled: false })

  test('Sign out still ends the session, as a plain form post', async ({ page, context }) => {
    // A third session, so this never races the test above (#249).
    await context.setExtraHTTPHeaders({
      Cookie: `__Host-kinmeet_session=${NO_JS_SIGN_OUT_SESSION_VALUE}`,
    })
    await open(page, '/admin')
    const signedOut = page.waitForResponse('**/api/auth/sign-out')
    await page.getByRole('button', { name: 'Sign out' }).click()
    const response = await signedOut
    // A page, not raw JSON: the browser is sent home.
    expect(response.status()).toBe(303)
    expect(response.headers().location).toBe('/')
    await expectCookieCleared(response)
    await expect(page).toHaveURL((url) => url.pathname === '/')
    await expect(page.locator('h1')).toBeVisible()
    await expectSignInNeeded(page)
  })
})

/** The sign-out answer tells the browser to forget the session cookie. */
async function expectCookieCleared(response: Response) {
  const cookies = (await response.headerValue('set-cookie')) ?? ''
  expect(cookies).toMatch(/__Host-kinmeet_session=;[^\n]*Max-Age=0/i)
}

/** The same cookie no longer opens the admin screens: they send the browser to the sign-in page (#232). */
async function expectSignInNeeded(page: Page) {
  const after = await page.request.get('/admin', { maxRedirects: 0 })
  expect(after.status()).toBe(302)
  expect(after.headers().location).toMatch(/^\/sign-in\?next=%2Fadmin$/)
}

/** Opens a builder tab and waits for its colours to settle, so the scan sees the finished page. */
async function openTab(page: Page, tab: string) {
  await page.getByRole('tab', { name: tab }).click()
  await expect(page.getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true')
  // Colours change with a short transition; scan the settled page, not a frame halfway.
  await page.waitForFunction(() => document.getAnimations().length === 0)
}

test('each tab of the builder passes the scan', async ({ page }) => {
  await open(page, FORM)
  for (const tab of ['Settings', 'Languages', 'Preview', 'Publish']) {
    await openTab(page, tab)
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

test('the Publish tab, with a problem listed, passes the scan', async ({ page }) => {
  await open(page, DRAFT)
  await openTab(page, 'Publish')
  const panel = page.getByRole('tabpanel', { name: /Publish/ })
  await expect(
    panel.getByRole('listitem').filter({ hasText: 'Answers can be kept for 6 months at most.' }),
  ).toBeVisible()
  await expectNoAxeFailures(page)
})

test('the alert after someone else saved passes the scan', async ({ page }) => {
  // Every save is answered as if another admin had saved first, so nothing is stored.
  await page.route('**/api/admin/f/*/draft', (route) =>
    route.fulfill({ status: 409, json: { ok: false, error: 'changed' } }),
  )
  await open(page, DRAFT)
  await openTab(page, 'Settings')
  const months = page.getByLabel('Months to keep the answers')
  await months.fill('3')
  await months.press('Tab')
  await expect(page.getByText('Someone else saved this form while you were working.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Reload the form' })).toBeVisible()
  await expectNoAxeFailures(page)
})

test('the check before passing a response to safeguarding passes the scan', async ({ page }) => {
  // Opened and scanned, never confirmed: nothing is handed over.
  await open(page, `${FORM}/responses`)
  await page.locator('.forms-responses__list button').first().click()
  await expect(page.locator('#response-heading')).toBeFocused()
  await page.getByRole('button', { name: 'Pass to safeguarding' }).click()
  await expect(page.getByRole('button', { name: 'Yes, pass it on' })).toBeVisible()
  await expectNoAxeFailures(page)
})

test('the check before exporting passes the scan, and the file is made in the browser', async ({
  page,
}) => {
  // The export's reply is made up here, so this needs no fresh passkey check and reads nothing.
  await page.route('**/api/admin/f/*/responses/export', (route) =>
    route.fulfill({
      json: {
        ok: true,
        slug: 'sample-form',
        complete: true,
        versions: {
          v: {
            number: 1,
            definition: {
              format: 1,
              pages: [
                {
                  id: 'p1',
                  title: 'About you',
                  items: [
                    {
                      kind: 'question',
                      id: 'name',
                      key: 'name',
                      type: 'text.short',
                      label: 'Your name',
                      dataClass: 'personal',
                    },
                  ],
                },
              ],
            },
          },
        },
        responses: [
          {
            id: 'r1',
            stage: 'received',
            receivedAt: 1_800_000_000,
            versionId: 'v',
            locale: 'en-GB',
            address: 'test.applicant@example.org',
            answers: { name: '=Test Applicant' },
          },
        ],
      },
    }),
  )
  await open(page, `${FORM}/responses`)
  await page.getByRole('button', { name: 'Export to a spreadsheet' }).click()
  await expect(page.getByText(/The file holds every answer/)).toBeFocused()
  await expectNoAxeFailures(page)

  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export the responses' }).click()
  const file = await download
  expect(file.suggestedFilename()).toMatch(/^sample-form-responses-\d{4}-\d{2}-\d{2}\.csv$/)
  const text = await (await file.createReadStream()).toArray()
  const csv = Buffer.concat(text).toString('utf8')
  expect(csv).toContain('"Your name"')
  expect(csv).toContain(`"'=Test Applicant"`)
  await expect(page.getByText('Responses in the file: 1.', { exact: false })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Export to a spreadsheet' })).toBeFocused()
})

// ---- reviews (#173): the server's answers are made up here, so nothing is stored ----

const RESPONSE_DETAIL = /\/api\/admin\/f\/[0-9a-f-]{36}\/responses\/[0-9a-f-]{36}$/

/** The seeded response, as the server sends it, with a review of the given shape added. */
async function withReview(page: Page, review: Record<string, unknown>, scores = false) {
  await page.route(RESPONSE_DETAIL, async (route) => {
    const real = await route.fetch()
    const body = (await real.json()) as {
      version: { definition: { workflow: { stages: { key: string; review?: unknown }[] } } }
    }
    const stage = body.version.definition.workflow.stages.find((s) => s.key === 'chatting')!
    stage.review = scores
      ? {
          mode: 'scores',
          reviewers: { role: 'secretary' },
          criteria: [
            { id: 'clear', label: 'Clear answers', max: 5 },
            { id: 'fit', label: 'Fits the role', max: 3, weight: 2 },
          ],
        }
      : { mode: 'vote', reviewers: { role: 'secretary' }, pass: 'majority', quorum: 2 }
    await route.fulfill({ response: real, json: { ...body, review } })
  })
}
const round = {
  stageKey: 'chatting',
  stage: 'Having a chat',
  open: true,
  released: false,
  inTheOpen: false,
  secret: false,
  submitted: 1,
  conflicted: 0,
  reviewer: true,
  decider: true,
  handOver: true,
  mine: null,
  tally: null,
  summary: null,
  reviews: null,
}

test('a vote to hand in, and the checks before a conflict or a release, pass the scan', async ({
  page,
}) => {
  await withReview(page, { ...round, mode: 'vote', quorum: 2, quorate: false })
  let sent: unknown = null
  await page.route('**/api/admin/f/*/responses/*/review', (route) => {
    sent = route.request().postDataJSON()
    return route.fulfill({ json: { ok: true } })
  })
  await open(page, `${FORM}/responses`)
  await page.locator('.forms-responses__list button').first().click()
  await expect(page.getByRole('heading', { name: 'Reviews' })).toBeVisible()
  await expectNoAxeFailures(page)

  await page.getByRole('radio', { name: 'For' }).check()
  await page.getByLabel('Comment (optional)').fill('A made-up note.')
  await page.getByRole('button', { name: 'Hand in your review' }).click()
  await expect(page.getByText('Your review has been handed in.')).toBeVisible()
  expect(sent).toEqual({ vote: 'for', comment: 'A made-up note.' })
  // The panel is drawn again, so focus goes to its heading rather than the page (Robin, #196).
  await expect(page.getByRole('heading', { name: 'Reviews' })).toBeFocused()

  await page.getByRole('button', { name: 'Declare a conflict of interest' }).click()
  await expect(page.getByText(/Declare a conflict if you know the person/)).toBeFocused()
  await expectNoAxeFailures(page)
  await page.getByRole('button', { name: 'Cancel' }).first().click()
  await expect(page.getByRole('button', { name: 'Declare a conflict of interest' })).toBeFocused()

  await page.getByRole('button', { name: 'Release the result' }).click()
  await expect(page.getByText(/Once released, reviewers see the result/)).toBeFocused()
  await expectNoAxeFailures(page)
})

test('released marks, with who gave which, pass the scan', async ({ page }) => {
  await withReview(
    page,
    {
      ...round,
      mode: 'scores',
      released: true,
      submitted: 2,
      quorum: null,
      quorate: true,
      mine: {
        id: 'a0000000-0000-4000-8000-000000000001',
        status: 'submitted',
        vote: null,
        scores: { clear: 4, fit: 3 },
        comment: 'A made-up note of mine.',
        at: 1_800_000_000,
      },
      summary: {
        reviews: 2,
        criteria: [
          {
            id: 'clear',
            label: 'Clear answers',
            max: 5,
            weight: 1,
            count: 2,
            mean: 3.5,
            low: 3,
            high: 4,
          },
          {
            id: 'fit',
            label: 'Fits the role',
            max: 3,
            weight: 2,
            count: 2,
            mean: 2.5,
            low: 2,
            high: 3,
          },
        ],
        total: 8.5,
        outOf: 11,
      },
      reviews: [
        {
          id: 'a0000000-0000-4000-8000-000000000001',
          name: 'Test Organiser',
          vote: null,
          scores: { clear: 4, fit: 3 },
          comment: 'A made-up note of mine.',
        },
        {
          id: 'a0000000-0000-4000-8000-000000000002',
          name: 'Test Reviewer',
          vote: null,
          scores: { clear: 3, fit: 2 },
          comment: 'A made-up note.',
        },
      ],
    },
    true,
  )
  await open(page, `${FORM}/responses`)
  await page.locator('.forms-responses__list button').first().click()
  await expect(page.getByRole('cell', { name: /3\.5 out of 5/ })).toBeVisible()
  await expect(page.getByText('Weighted total: 8.5 out of 11')).toBeVisible()
  await expectNoAxeFailures(page)

  // A comment can go to the safeguarding lead on its own, after a check (Ezra, #196).
  let passed = ''
  await page.route('**/api/admin/f/*/responses/*/review/*/safeguarding', (route) => {
    passed = route.request().url()
    return route.fulfill({ json: { ok: true } })
  })
  await expect(
    page.getByRole('button', { name: 'Pass your comment to safeguarding' }),
  ).toBeVisible()
  await page.getByRole('button', { name: "Pass Test Reviewer's comment to safeguarding" }).click()
  await expect(page.getByText(/This moves the comment to the safeguarding lead/)).toBeFocused()
  await expectNoAxeFailures(page)
  await page.getByRole('button', { name: 'Yes, pass it on' }).click()
  await expect(
    page.getByText('The comment was passed to the safeguarding lead and deleted here.'),
  ).toBeVisible()
  expect(passed).toContain('/review/a0000000-0000-4000-8000-000000000002/safeguarding')
})

test('a secret vote asks for no comment', async ({ page }) => {
  await withReview(page, { ...round, mode: 'vote', secret: true, quorum: 2, quorate: false })
  let sent: unknown = null
  await page.route('**/api/admin/f/*/responses/*/review', (route) => {
    sent = route.request().postDataJSON()
    return route.fulfill({ json: { ok: true } })
  })
  await open(page, `${FORM}/responses`)
  await page.locator('.forms-responses__list button').first().click()
  await expect(page.getByText(/A secret vote takes no comment/)).toBeVisible()
  await expect(page.getByLabel('Comment (optional)')).toHaveCount(0)
  await expectNoAxeFailures(page)
  await page.getByRole('radio', { name: 'Against' }).check()
  await page.getByRole('button', { name: 'Hand in your review' }).click()
  await expect(page.getByText('Your review has been handed in.')).toBeVisible()
  expect(sent).toEqual({ vote: 'against' })
})

test('the reviews waiting for someone pass the scan and open the response', async ({ page }) => {
  await page.route('**/api/admin/f/reviews', (route) =>
    route.fulfill({
      json: {
        ok: true,
        reviews: [
          {
            formId: '00000000-0000-4000-8000-0000000f0001',
            slug: 'sample-form',
            title: 'Sample form',
            responseId: '00000000-0000-4000-8000-0000000f0101',
            receivedAt: 1_800_000_000,
            stage: 'Having a chat',
            mode: 'vote',
            done: false,
            released: false,
            openedAt: 1_800_000_000,
          },
          {
            formId: '00000000-0000-4000-8000-0000000f0001',
            slug: 'sample-form',
            title: 'Sample form',
            responseId: '00000000-0000-4000-8000-0000000f0102',
            receivedAt: 1_800_000_100,
            stage: 'Having a chat',
            mode: 'scores',
            done: true,
            released: true,
            openedAt: 1_800_000_100,
          },
        ],
      },
    }),
  )
  await open(page, '/admin/forms/reviews')
  await expect(page.getByRole('heading', { name: 'Waiting for your review' })).toBeVisible()
  await expectNoAxeFailures(page)
  await page
    .getByRole('link', { name: /Sample form: received/ })
    .first()
    .click()
  await expect(page).toHaveURL(/responses\?response=00000000-0000-4000-8000-0000000f0101$/)
  await expect(page.locator('#response-heading')).toBeFocused()
})

test('the Stages tab, with a review set up, passes the scan', async ({ page }) => {
  // Every save is refused, so the seeded draft stays as it was.
  await page.route('**/api/admin/f/*/draft', (route) =>
    route.fulfill({ status: 409, json: { ok: false, error: 'changed' } }),
  )
  await open(page, DRAFT)
  await openTab(page, 'Stages')
  await page.getByRole('checkbox', { name: 'Ask for reviews' }).check()
  await expect(page.getByText('How they review')).toBeVisible()
  await expectNoAxeFailures(page)
})

// The theme sets disabled filled and outlined buttons to the site's disabled colours at full
// opacity (app.config.ts). Icon-only ghost buttons, such as the first page's "move up", keep Nuxt
// UI's fade, so people can still see which actions are unavailable (Robin, #315).
test('a disabled icon button in the builder still looks unavailable', async ({ page }) => {
  await open(page, FORM)
  await page.waitForFunction(() => document.getAnimations().length === 0)
  // Icon buttons are named by aria-label; a disabled tick box (also a button) fades on its tile.
  const faded = await page
    .locator('main button[aria-label]:disabled')
    .evaluateAll((buttons) =>
      buttons
        .filter((button) => !button.textContent?.trim() && button.querySelector('svg'))
        .map((button) => Number(getComputedStyle(button).opacity)),
    )
  expect(faded.length).toBeGreaterThan(0)
  for (const opacity of faded) expect(opacity).toBeLessThan(1)
})

// The people admin (#230 part 2). The seeded secretary has not confirmed with a passkey, so
// adding an own-email helper works, and adding a managed account asks for the passkey first.
test('adding a person shows them on the list and their page, which pass the scan', async ({
  page,
}) => {
  await open(page, '/admin/people/new')
  await page.getByRole('radio', { name: 'Their own email address, as a helper' }).check()
  await page.getByRole('textbox', { name: 'Community name' }).fill('Test Helper')
  await page.getByRole('textbox', { name: 'Their email address' }).fill('test.helper@example.com')
  await page.getByRole('button', { name: 'Add this person' }).click()
  await expect(page.getByRole('heading', { name: 'Test Helper has been added.' })).toBeFocused()
  await expectNoAxeFailures(page)

  await page.getByRole('link', { name: 'Open their page' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Test Helper' })).toBeVisible()
  await expect(page.getByText('Own email address', { exact: true })).toBeVisible()
  // Never the address itself.
  await expect(page.getByText('test.helper@example.com')).toHaveCount(0)
  await expectNoAxeFailures(page)

  // After any action the button pressed may be gone, so focus moves to what was said (Robin,
  // #342 and #356). Every action shares this; closing reaches it here, refused for the passkey.
  await page.getByRole('checkbox', { name: /I understand closing can.t be undone/ }).check()
  await page.getByRole('button', { name: 'Close this account' }).click()
  const notice = page.locator('[role="status"][tabindex="-1"]')
  await expect(notice).toContainText("This needs you to confirm it's you, with your passkey.")
  await expect(notice).toBeFocused()

  await open(page, '/admin/people')
  await expect(page.getByRole('link', { name: 'Test Helper' }).first()).toBeVisible()
  await expect(page.getByText('test.helper@example.com')).toHaveCount(0)
})

test('adding a managed account asks for a passkey check first, and the refusal passes the scan', async ({
  page,
}) => {
  await open(page, '/admin/people/new')
  await page.getByRole('textbox', { name: 'Community name' }).fill('Test Organiser')
  await page.getByRole('textbox', { name: 'Kinmeet address' }).fill('test.organiser')
  await page.getByRole('button', { name: 'Add this person' }).click()
  await expect(
    page.getByText("This needs you to confirm it's you, with your passkey."),
  ).toBeVisible()
  await expect(
    page.getByRole('link', { name: "Confirm it's you with your passkey" }),
  ).toHaveAttribute('href', /^\/api\/auth\/sign-in\?confirm=1&next=%2Fadmin%2Fpeople%2Fnew$/)
  await expectNoAxeFailures(page)
})

// The admin is organised by what each form is for (#321): say hello messages in one place and
// applications in another, with no link to a list of every form. Each area finds its forms by
// purpose, and the screens they lead to come back to the same area.
test.describe('the admin areas', () => {
  test('the home links to say hello messages and applications, not to every form', async ({
    page,
  }) => {
    await open(page, '/admin')
    const main = page.locator('main')
    await expect(main.getByRole('link', { name: 'Say hello messages' })).toHaveAttribute(
      'href',
      '/admin/hello',
    )
    await expect(main.getByRole('link', { name: 'Applications' })).toHaveAttribute(
      'href',
      '/admin/applications',
    )
    await expect(page.locator('a[href="/admin/forms"]')).toHaveCount(0)
    await main.getByRole('link', { name: 'Say hello messages' }).click()
    await expect(page).toHaveURL((url) => url.pathname === '/admin/hello')
    await expect(page.locator('h1')).toHaveText('Say hello messages')
  })

  test('say hello shows who is waiting, and the form screen comes back to it', async ({ page }) => {
    await open(page, '/admin/hello')
    const glance = page.getByRole('region', { name: 'At a glance' })
    // seed-hello.ts: three waiting, the oldest nine days; three replied and kept, two deleted.
    await expect(glance).toContainText('Waiting for a reply3')
    await expect(glance).toContainText('The oldest has waited 9 days, past the week we promise.')
    await expect(glance).toContainText('Replied5')
    await expect(glance).toContainText('3 are still kept.')
    const rows = page.locator('main table tbody tr')
    await expect(rows).toHaveCount(3)
    // Waiting oldest first, as they should be answered.
    await expect(rows.first()).toContainText('Sample Otter')
    await expect(rows.first()).toContainText('Waiting 9 days')
    await expect(page.locator('main table')).not.toContainText('example.org')

    await page.getByRole('link', { name: /^Replied/ }).click()
    await expect(page).toHaveURL(/show=replied/)
    await expect(rows.first()).toContainText('Sample Wren')
    await expect(page.getByRole('link', { name: /^Replied/ })).toHaveAttribute(
      'aria-current',
      'page',
    )

    await page.getByRole('link', { name: 'Change the form' }).click()
    await expect(page).toHaveURL(/^[^?]*\/admin\/forms\/[0-9a-f-]{36}$/)
    await page.getByRole('link', { name: 'Back to say hello messages' }).click()
    await expect(page).toHaveURL((url) => url.pathname === '/admin/hello')
  })

  test('a say hello message opens as a conversation, and closing it goes back to its row', async ({
    page,
  }) => {
    await open(page, '/admin/hello')
    const opener = page.getByRole('button', { name: 'Open the conversation with Test Kestrel' })
    await opener.click()
    const dialog = page.getByRole('dialog', { name: 'Test Kestrel' })
    await expect(dialog).toBeVisible()
    await expect(page).toHaveURL(/message=/)
    await expect(dialog).toContainText('test.kestrel@example.org')
    await expect(dialog).toContainText('Do they need to stay the whole time?')
    // This Worker is a test site, so replies are kept but never emailed (#396).
    await expect(dialog.getByRole('textbox', { name: 'Your reply' })).toBeVisible()
    await expect(dialog).toContainText('This is a test site, so nothing is really emailed.')
    await expect(dialog.getByRole('button', { name: 'I replied another way' })).toBeVisible()
    await expectNoAxeFailures(page)

    // A check before passing it on, which says what happens, and can be backed out of.
    await dialog.getByRole('button', { name: 'Pass to safeguarding' }).click()
    await expect(dialog).toContainText('Only the lead and deputy will be able to read it')
    await expect(dialog.getByRole('button', { name: 'Yes, pass it on' })).toBeFocused()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog.getByRole('button', { name: 'Pass to safeguarding' })).toBeFocused()

    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(opener).toBeFocused()
    await expect(page).not.toHaveURL(/message=/)
  })

  test('every part of a conversation can be reached on a very small screen', async ({ page }) => {
    // 320 by 256: a 1280 by 1024 screen zoomed to 400% (WCAG 1.4.10), or a phone with its
    // keyboard open. Nothing in the conversation may be cut off (Robin, #411).
    await page.setViewportSize({ width: 320, height: 256 })
    await open(page, '/admin/hello')
    await page.getByRole('button', { name: 'Open the conversation with Test Kestrel' }).click()
    const dialog = page.getByRole('dialog', { name: 'Test Kestrel' })
    // The conversation itself has room, and the keyboard can reach it to scroll it.
    const thread = dialog.getByRole('list', { name: 'Conversation' })
    await expect(thread).toHaveAttribute('tabindex', '0')
    const first = thread.getByText('Do they need to stay the whole time?')
    await first.scrollIntoViewIfNeeded()
    await expect(first).toBeInViewport({ ratio: 1 })
    for (const control of [
      dialog.getByRole('textbox', { name: 'Your reply' }),
      dialog.getByRole('button', { name: 'Send reply' }),
      dialog.getByRole('button', { name: 'I replied another way' }),
      dialog.getByRole('button', { name: 'Pass to safeguarding' }),
      dialog.getByRole('button', { name: 'Delete now' }),
    ]) {
      await control.scrollIntoViewIfNeeded()
      await expect(control).toBeInViewport({ ratio: 1 })
    }
    await page.keyboard.press('Escape')
  })

  test('a reply sent from the conversation shows on our side, and is kept', async ({ page }) => {
    // Sample Wren was already replied to, so the waiting counts other tests check don't change.
    await open(page, '/admin/hello')
    await page.getByRole('link', { name: /^Replied/ }).click()
    await page.getByRole('button', { name: 'Open the conversation with Sample Wren' }).click()
    const dialog = page.getByRole('dialog', { name: 'Sample Wren' })
    const box = dialog.getByRole('textbox', { name: 'Your reply' })
    await dialog.getByRole('button', { name: 'Send reply' }).click()
    await expect(dialog).toContainText('Write your reply first.')
    await expect(box).toBeFocused()
    await box.fill('Yes: the link is on the Discord page of the website.')
    await dialog.getByRole('button', { name: 'Send reply' }).click()
    await expect(dialog.getByRole('status')).toContainText(
      'Reply kept, but not emailed, because this is a test site.',
    )
    await expect(dialog).toContainText('Yes: the link is on the Discord page of the website.')
    await expect(dialog).toContainText('You, ')
    await expect(box).toHaveValue('')
    await expectNoAxeFailures(page)
  })

  test('applications lists the application forms only, and their screens come back to it', async ({
    page,
  }) => {
    await open(page, '/admin/applications')
    const table = page.locator('main table')
    await expect(table.getByRole('rowheader').first()).toContainText('Founding trustee')
    await expect(table).not.toContainText('/f/hello')
    const row = table.getByRole('row').filter({ hasText: '/f/sample-form' })
    await expect(row).toContainText('Open')
    // One made-up application, not yet decided: waiting and kept.
    await expect(row.getByRole('cell').nth(1)).toHaveText('1')
    await expect(row.getByRole('cell').nth(2)).toHaveText('1')
    await expect(table.getByRole('row').filter({ hasText: '/f/sample-draft' })).toContainText(
      'Not published',
    )
    await expect(
      page.getByRole('heading', { name: 'Open applications for another role' }),
    ).toBeVisible()

    await row.getByRole('link', { name: 'Read applications' }).click()
    await expect(page).toHaveURL(/\/admin\/forms\/[0-9a-f-]{36}\/responses$/)
    await page.getByRole('link', { name: 'Back to applications' }).click()
    await expect(page).toHaveURL((url) => url.pathname === '/admin/applications')

    await row.getByRole('link', { name: 'Change the questions' }).click()
    await expect(page).toHaveURL(/\/admin\/forms\/[0-9a-f-]{36}$/)
    await page.getByRole('link', { name: 'Back to applications' }).click()
    await expect(page).toHaveURL((url) => url.pathname === '/admin/applications')
  })

  test('the forms list still works, though nothing links to it', async ({ page }) => {
    await open(page, '/admin/forms')
    await expect(page.locator('main table')).toContainText('/f/hello')
  })
})

// The built Worker once failed every passkey route with a 500, because `tsyringe` (loaded by the
// passkey library) needs the `Reflect` metadata API before it loads (server/plugins). This Worker
// has no passkey settings, so the route must refuse with 503, never fail.
test('the passkey routes load in the built Worker', async ({ page, baseURL }) => {
  const own = new URL(baseURL!).origin
  const response = await page.request.post('/api/auth/passkey/sign-in/start', {
    headers: { Origin: own, 'Content-Type': 'application/json' },
    data: {},
  })
  expect(response.status()).not.toBe(500)
})
