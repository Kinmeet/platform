import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page, type Response } from '@playwright/test'
import { accessRoutes, draftRoutes } from '../../shared/routes'
import { promisePage } from '../../shared/pages/promise'
import { watchPage, type PageProblems } from './helpers'
import {
  APPS_SESSION_VALUE,
  DATES_FORM,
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
  // The page itself, not either of the site's error pages, which have h1s of their own (#384).
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: /^(Something went wrong|We can't find that page)$/,
    }),
  ).toHaveCount(0)
}

async function expectNoAxeFailures(page: Page) {
  // A modal fades in; scan what is drawn once it has settled, not a frame half-way through.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        // An animation cut short (a button's spinner swapped out) rejects; it has settled too.
        .map((a) => a.finished.catch(() => undefined)),
    ),
  )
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
  // The overview's quick action, not the sidebar's link, which leads to the same place.
  await page.getByRole('main').getByRole('link', { name: 'Find a volunteer' }).click()
  await expect(page).toHaveURL((url) => url.pathname === '/admin/directory')
  const table = page.getByRole('table')
  await expect(table.getByRole('rowheader', { name: 'Test Ash' })).toBeVisible()
  await expect(table.getByRole('rowheader', { name: 'Test Birch' })).toBeVisible()
  // The role comes from the team that Sample Group sits inside.
  await expect(table.getByText('Central team').first()).toBeVisible()
  // Suspended people are left out, and no sign-in address is ever shown.
  await expect(page.getByText('Test Suspended')).toHaveCount(0)
  await expect(page.locator('main')).not.toContainText('@')
  await expectNoAxeFailures(page)

  // A group: who manages it above its members, and who each member reports to.
  const groups = page.getByRole('navigation', { name: 'Groups' })
  await groups.getByRole('link', { name: /^Sample Group\s*2 people$/ }).click()
  await expect(page).toHaveURL((url) => url.searchParams.get('group') === 'sample')
  await expect(page.getByRole('heading', { level: 2, name: 'Sample Group' })).toBeVisible()
  await expect(groups.locator('[aria-current="page"]')).toHaveCount(1)
  await expect(groups.locator('[aria-current="page"]')).toHaveAttribute(
    'href',
    '/admin/directory?group=sample',
  )
  const managers = page.getByRole('region', { name: 'Managed by' })
  await expect(managers.getByRole('button', { name: /Test Ash/ })).toBeVisible()
  const members = page.getByRole('region', { name: 'Members' })
  const birch = members.getByRole('row', { name: /Test Birch/ })
  await expect(birch.getByRole('cell', { name: 'Test Ash' })).toBeVisible()
  await expectNoAxeFailures(page)

  // Search narrows the list and says how many it shows.
  await page.getByRole('searchbox', { name: 'Search Sample Group' }).fill('Birch')
  await expect(page.getByText('Showing 1 of 2')).toBeVisible()

  // A person opens in a slide-over, with their reporting line.
  await members.getByRole('button', { name: 'Test Birch' }).click()
  const profile = page.getByRole('dialog', { name: 'Test Birch' })
  await expect(profile.getByRole('button', { name: 'Test Ash' }).first()).toBeVisible()
  await expect(profile).not.toContainText('@')
  await expectNoAxeFailures(page)
  await page.keyboard.press('Escape')
  await expect(profile).toHaveCount(0)

  // A group nobody manages says so.
  await groups.getByRole('link', { name: /^All group volunteers\s*\d+ people$/ }).click()
  await expect(
    page.getByText('Nobody manages All group volunteers yet.', { exact: true }),
  ).toBeVisible()
})

test('The org chart shows who reports to whom, with a gap where nobody manages a group (#234)', async ({
  page,
}) => {
  await open(page, '/admin/directory')
  await page
    .getByRole('navigation', { name: 'Admin areas' })
    .getByRole('link', { name: 'Org chart' })
    .click()
  await expect(page).toHaveURL((url) => url.pathname === '/admin/directory/org-chart')
  const chart = page.getByRole('region', { name: 'Reporting lines' })
  // Test Ash manages Sample Group, so Test Birch sits under them.
  await expect(chart.getByRole('button', { name: /Test Ash/ })).toBeVisible()
  await expect(chart.getByRole('button', { name: /Test Birch/ })).toBeVisible()
  await expect(page.getByText('Test Suspended')).toHaveCount(0)
  await expect(page.locator('main')).not.toContainText('@')
  await expectNoAxeFailures(page)

  await page.getByRole('searchbox', { name: 'Find someone' }).fill('Birch')
  await expect(page.getByText('1 person matches.')).toBeVisible()
  await page.getByRole('switch', { name: 'Show safeguarding roles' }).click()
  await expect(
    page.getByText('Safeguarding concerns go straight to the safeguarding lead'),
  ).toBeVisible()
  await expectNoAxeFailures(page)

  await chart.getByRole('button', { name: /Test Birch/ }).click()
  await expect(page.getByRole('dialog', { name: 'Test Birch' })).toBeVisible()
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
  // A plain way back to the public site, not only the wordmark (#398).
  await expect(
    page
      .getByRole('complementary')
      .getByRole('link', { name: 'Go to the Kinmeet website', exact: true }),
  ).toHaveAttribute('href', '/')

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
  // The way back to the public site keeps its name too, read out and in a tooltip (#398).
  const site = page
    .getByRole('complementary')
    .getByRole('link', { name: 'Go to the Kinmeet website', exact: true })
  await expect(site).toHaveAttribute('href', '/')
  await site.focus()
  await expect(page.getByRole('tooltip')).toHaveText('Go to the Kinmeet website')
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
  for (const tab of ['Settings', 'Languages']) {
    await openTab(page, tab)
    await expectNoAxeFailures(page)
  }
})

/** Waits for colours and slide-overs to settle, so the scan sees the finished page. */
const settled = (page: Page) => page.waitForFunction(() => document.getAnimations().length === 0)

test('the builder with its details closed, and its preview, pass the scan', async ({ page }) => {
  await open(page, FORM)
  await page.getByRole('button', { name: 'Close the details' }).click()
  await expect(page.locator('.forms-builder__details')).toHaveCount(0)
  await settled(page)
  await expectNoAxeFailures(page)
  await page.getByRole('button', { name: 'Preview', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Preview', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await settled(page)
  await expectNoAxeFailures(page)
})

test('dates and times are typed day, month, year in the site’s own fields, with a calendar (B27)', async ({
  page,
}) => {
  await open(page, `/admin/forms/${DATES_FORM}`)
  await page.getByRole('button', { name: 'Preview', exact: true }).click()
  await settled(page)
  const preview = page.locator('.forms-fill')
  // No browser date or time picker anywhere: only Nuxt UI's hidden copies of the values.
  await expect(
    page.locator(
      'input[type="date"]:not([aria-hidden="true"]), input[type="time"]:not([aria-hidden="true"]), input[type="datetime-local"]',
    ),
  ).toHaveCount(0)

  // The date question: day first, then month, then year, typed from the keyboard.
  // The question is a fieldset named by its legend; the date field inside it is a group too.
  const date = preview.locator('#answer-day [role="group"]')
  await expect(date).toHaveAccessibleName('Sample date')
  const day = date.getByRole('spinbutton', { name: 'day' })
  await day.focus()
  await page.keyboard.type('05032027')
  await expect(date.getByRole('spinbutton')).toHaveText(['05', '03', '2027'])
  // The ring goes round the whole field while a part has focus.
  await expect(date.getByRole('spinbutton', { name: 'year' })).toBeFocused()
  const ring = await date.evaluate((el) => getComputedStyle(el).outlineStyle)
  expect(ring).toBe('solid')

  // Tab goes on to the calendar, which opens from the keyboard and returns focus when closed.
  await page.keyboard.press('Tab')
  const calendarButton = page.getByRole('button', {
    name: 'Choose a date from a calendar: Sample date',
    exact: true,
  })
  await expect(calendarButton).toBeFocused()
  await page.keyboard.press('Enter')
  const calendar = page.getByRole('dialog')
  await expect(calendar).toBeVisible()
  await settled(page)
  await expectNoAxeFailures(page)
  await page.keyboard.press('Escape')
  await expect(calendar).toBeHidden()
  await expect(calendarButton).toBeFocused()

  // The time: hours and minutes on the 24-hour clock.
  const time = preview.locator('#answer-at [role="group"]')
  await expect(time).toHaveAccessibleName('Sample time (optional)')
  await time.getByRole('spinbutton', { name: 'hour' }).focus()
  await page.keyboard.type('1830')
  await expect(time.getByRole('spinbutton')).toHaveText(['18', '30'])
  await expectNoAxeFailures(page)
})

test('a response, and the check before deleting it, pass the scan', async ({ page }) => {
  await open(page, `${FORM}/responses`)
  await page.locator('.forms-responses__read button').first().click()
  await expect(page.locator('#response-heading')).toBeFocused()
  await expect(page.getByText('Test Applicant')).toBeVisible()
  await expectNoAxeFailures(page)

  await page.getByRole('button', { name: 'Delete now' }).click()
  await expect(page.getByText("It can't be undone.")).toBeFocused()
  await expectNoAxeFailures(page)
})

test('the responses as a table and as a board pass the scan (#387)', async ({ page }) => {
  await open(page, `${FORM}/responses`)
  await expect(page.locator('.forms-tile').first()).toBeVisible()
  await expectNoAxeFailures(page)

  await page.getByRole('button', { name: 'Board' }).click()
  await expect(page).toHaveURL(/\?view=board$/)
  await expect(page.locator('.forms-board__card').first()).toBeVisible()
  await expectNoAxeFailures(page)
})

test('a card dragged to a stage it can move to moves it, with no policy violation (#403)', async ({
  page,
}) => {
  // The move is answered here, so the seeded response stays where it is for the other tests.
  let moved: unknown = null
  await page.route('**/api/admin/f/*/responses/*/move', (route) => {
    moved = route.request().postDataJSON()
    return route.fulfill({ json: { ok: true } })
  })
  await open(page, `${FORM}/responses`)
  await page.getByRole('button', { name: 'Board' }).click()
  const card = page.locator('.forms-board__card').first()
  await expect(card).toBeVisible()
  const from = (await card.boundingBox())!
  await page.mouse.move(from.x + 20, from.y + 20)
  await page.mouse.down()
  await page.mouse.move(from.x + 40, from.y + 30, { steps: 5 })
  // dnd-kit's style element is in place now; the afterEach check fails on a CSP violation.
  const target = page.locator('.forms-board__column--takes').first()
  await expect(target).toBeVisible()
  const to = (await target.boundingBox())!
  await page.mouse.move(to.x + to.width / 2, to.y + 40, { steps: 10 })
  await page.mouse.up()
  // A move that needs a reason opens the response asking for it; any other is sent at once.
  await expect
    .poll(
      async () => moved !== null || (await page.locator('[role="dialog"] textarea').count()) > 0,
    )
    .toBe(true)
})

test('the publish panel, with a problem listed, passes the scan', async ({ page }) => {
  await open(page, DRAFT)
  await page.getByRole('button', { name: /^Publish/ }).click()
  const panel = page.getByRole('dialog', { name: 'Publish' })
  await expect(panel).toBeVisible()
  await settled(page)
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
  await page.locator('.forms-responses__read button').first().click()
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
  await page.getByRole('button', { name: 'Export the answers' }).click()
  const file = await download
  expect(file.suggestedFilename()).toMatch(/^sample-form-responses-\d{4}-\d{2}-\d{2}\.csv$/)
  const text = await (await file.createReadStream()).toArray()
  const csv = Buffer.concat(text).toString('utf8')
  expect(csv).toContain('"Your name"')
  expect(csv).toContain(`"'=Test Applicant"`)
  await expect(page.getByText('Answers in the file: 1.', { exact: false })).toBeVisible()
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
  await page.locator('.forms-responses__read button').first().click()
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
  await page.locator('.forms-responses__read button').first().click()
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
  await page.locator('.forms-responses__read button').first().click()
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
  await expect(page.getByRole('tab', { name: 'Waiting for you (1)' })).toBeVisible()
  await expectNoAxeFailures(page)
  // The other tab, with its result released, passes the scan too, and keeps its place in the address.
  await page.getByRole('tab', { name: 'Reviewed, waiting for others (1)' }).click()
  await expect(page).toHaveURL(/show=done/)
  // The phone copy of the badge is hidden on the desktop, so only the shown one counts.
  await expect(page.getByText('Result released').filter({ visible: true })).toHaveCount(1)
  await expectNoAxeFailures(page)
  await page.getByRole('tab', { name: 'Waiting for you (1)' }).click()
  await page
    .getByRole('link', { name: /Sample form, Having a chat stage: received/ })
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
  // Their page opens in a slide-over above the list (the founder's option D).
  const details = page.getByRole('dialog', { name: 'Test Helper' })
  await expect(details).toBeVisible()
  await expect(details.getByText('Own email address', { exact: true }).first()).toBeVisible()
  // Never the address itself.
  await expect(page.getByText('test.helper@example.com')).toHaveCount(0)
  await expectNoAxeFailures(page)

  // After any action the button pressed may be gone, so focus moves to what was said (Robin,
  // #342 and #356). Every action shares this; closing reaches it here, refused for the passkey.
  // Closing can't be undone, so it asks first, in a dialog of its own.
  await details.getByRole('button', { name: 'Close the account' }).click()
  const confirm = page.getByRole('dialog', { name: "Close Test Helper's account?" })
  const closeButton = confirm.getByRole('button', { name: 'Close this account' })
  await expect(closeButton).toBeDisabled()
  await confirm.getByRole('checkbox', { name: /I understand closing can.t be undone/ }).check()
  await closeButton.click()
  await expect(confirm).toBeHidden()
  // The passkey re-check opens on the page first (#377), above the slide-over: its button is
  // clicked, which only works if nothing covers it (#401). Closed without confirming, the
  // refusal is said and focused as before.
  const dialog = page.getByRole('dialog', { name: "Confirm it's you" })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Close without confirming' }).click()
  await expect(dialog).toBeHidden()
  const notice = details.locator('[role="status"][tabindex="-1"]')
  await expect(notice).toContainText("This needs you to confirm it's you, with your passkey.")
  await expect(notice).toBeFocused()

  await open(page, '/admin/people')
  await expect(page.getByRole('link', { name: 'Test Helper' }).first()).toBeVisible()
  await expect(page.getByText('test.helper@example.com')).toHaveCount(0)
})

// The list's filters and search live in the address, and a person opens over the list and
// closes back to it as it was left (the founder's option D).
test('the people list filters by status and search, and a person opens over it', async ({
  page,
}) => {
  await open(page, '/admin/people')
  const table = page.getByRole('table')
  await expect(table.getByRole('rowheader', { name: /Test Ash/ })).toBeVisible()
  // Managed accounts show their whole Kinmeet address.
  await expect(table.getByText(/^test\.ash@/)).toBeVisible()

  await page.getByRole('button', { name: /Suspended/ }).click()
  await expect(page).toHaveURL(/status=suspended/)
  await expect(page.getByRole('button', { name: /Suspended/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(table.getByRole('rowheader', { name: /Test Suspended/ })).toBeVisible()
  await expect(table.getByRole('rowheader', { name: /Test Ash/ })).toHaveCount(0)
  await expectNoAxeFailures(page)

  // Typing straight after choosing a filter builds on that filter, even while its change to the
  // address is still on its way.
  await page.getByRole('button', { name: /Everyone/ }).click()
  await page.getByRole('searchbox', { name: 'Search people' }).fill('birch')
  await expect(page).toHaveURL((url) => url.search === '?q=birch')
  await expect(table.getByRole('rowheader', { name: /Test Birch/ })).toBeVisible()
  await expect(table.getByRole('rowheader', { name: /Test Ash/ })).toHaveCount(0)

  const birch = table.getByRole('link', { name: 'Test Birch' })
  await birch.click()
  const details = page.getByRole('dialog', { name: 'Test Birch' })
  await expect(details).toBeVisible()
  // Focus moves into the slide-over, not onto the list's heading behind it.
  await expect(details.locator(':focus')).toHaveCount(1)
  await expect(page).toHaveURL(/\/admin\/people\/[^?]+\?q=birch/)
  await expectNoAxeFailures(page)
  await page.keyboard.press('Escape')
  await expect(details).toBeHidden()
  await expect(page).toHaveURL(
    (url) => url.pathname === '/admin/people' && url.search === '?q=birch',
  )
  // Closing puts focus back on the person's row (#401).
  await expect(birch).toBeFocused()

  await page.getByRole('searchbox', { name: 'Search people' }).fill('nobody like this')
  await expect(page.getByRole('heading', { name: 'Nobody matches' })).toBeVisible()
  await page.getByRole('button', { name: 'Show everyone' }).click()
  await expect(table.getByRole('rowheader', { name: /Test Ash/ })).toBeVisible()
})

test('a person loaded directly opens over the filtered list, and closes back to it', async ({
  page,
}) => {
  const response = await page.goto(
    '/admin/people/00000000-0000-4000-8000-0000000d0102?status=active',
    { waitUntil: 'networkidle' },
  )
  expect(response?.status()).toBe(200)
  const details = page.getByRole('dialog', { name: 'Test Birch' })
  await expect(details).toBeVisible()

  // Giving a role without choosing one says so on the field, and Cancel hands focus back (#401).
  const giveRole = details.getByRole('button', { name: 'Give a role' })
  await giveRole.click()
  await details.getByRole('button', { name: 'Give this role' }).click()
  await expect(details.getByText('Choose a role from the list.')).toBeVisible()
  await expect(details.getByRole('combobox')).toBeFocused()
  await details.getByRole('button', { name: 'Cancel' }).click()
  await expect(giveRole).toBeFocused()

  await details.getByRole('button', { name: 'Close' }).first().click()
  await expect(details).toBeHidden()
  await expect(page).toHaveURL(
    (url) => url.pathname === '/admin/people' && url.search === '?status=active',
  )
  await expect(page.getByRole('button', { name: /Active/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('table').getByRole('link', { name: 'Test Birch' })).toBeFocused()
})

test('adding a managed account asks for a passkey check first, on the page, and passes the scan', async ({
  page,
}) => {
  await open(page, '/admin/people/new')
  await page.getByRole('textbox', { name: 'Community name' }).fill('Test Organiser')
  await page.getByRole('textbox', { name: 'Kinmeet address' }).fill('test.organiser')
  await page.getByRole('button', { name: 'Add this person' }).click()
  // The re-check opens here as a small modal (#377), not a trip to another page.
  const dialog = page.getByRole('dialog', { name: "Confirm it's you" })
  await expect(dialog).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/admin/people/new')
  await expectNoAxeFailures(page)
  // Passkeys aren't set up on this local Worker, so the re-check is refused; the modal says so
  // in its own alert and stays open. (The Kinmeet mail and confirmed cases are in
  // tests/nuxt/app/passkey-check.test.ts.)
  await dialog.getByRole('button', { name: 'Confirm with your passkey' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Passkeys aren')
  await expectNoAxeFailures(page)
  // Closed without confirming: the refusal stays on the page, with a way to open it again.
  await dialog.getByRole('button', { name: 'Close without confirming' }).click()
  await expect(dialog).toBeHidden()
  await expect(
    page.getByText("This needs you to confirm it's you, with your passkey."),
  ).toBeVisible()
  // Focus is not left on the body: it is back on the button pressed, or on the page's notice.
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.tagName ?? 'BODY'))
    .not.toBe('BODY')
  await page.getByRole('button', { name: "Confirm it's you" }).click()
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  // Focus goes back to the button that opened it (WCAG 2.4.3).
  await expect(page.getByRole('button', { name: "Confirm it's you" })).toBeFocused()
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
    // The overview's numbers: each tile is one link, named by its area first.
    const tiles = page.locator('main .admin-tiles')
    await expect(tiles.getByRole('link', { name: /^Say hello/ })).toHaveAttribute(
      'href',
      '/admin/hello',
    )
    await expect(tiles.getByRole('link', { name: /^Applications/ })).toHaveAttribute(
      'href',
      '/admin/applications',
    )
    await expect(page.locator('a[href="/admin/forms"]')).toHaveCount(0)
    await tiles.getByRole('link', { name: /^Say hello/ }).click()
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

    await page.getByRole('link', { name: /^\d+ Replied$/ }).click()
    await expect(page).toHaveURL(/show=replied/)
    await expect(rows.first()).toContainText('Sample Wren')
    await expect(page.getByRole('link', { name: /^\d+ Replied$/ })).toHaveAttribute(
      'aria-current',
      'page',
    )

    await page.getByRole('link', { name: 'Change the form' }).click()
    await expect(page).toHaveURL(/^[^?]*\/admin\/forms\/[0-9a-f-]{36}$/)
    // The builder's way back is the admin bar's trail.
    await page
      .getByRole('navigation', { name: 'You are here' })
      .getByRole('link', { name: 'Say hello' })
      .click()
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
    await page.getByRole('link', { name: /^\d+ Replied$/ }).click()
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
    // Rows are named by the volunteer role that shares the form's address (ADR-0020).
    await expect(table.getByRole('rowheader').first()).toContainText('Trustee')
    await expect(table.getByRole('rowheader').first()).toContainText('/roles/trustee/apply')
    await expect(table).not.toContainText('Founding trustee')
    await expect(table).not.toContainText('/f/hello')
    const row = table.getByRole('row').filter({ hasText: '/f/sample-form' })
    await expect(row).toContainText('Taking applications')
    // One made-up application, not yet decided: waiting and kept.
    await expect(row.getByRole('cell').nth(1)).toHaveText('1')
    await expect(row.getByRole('cell').nth(2)).toHaveText('1')
    // A form that isn't published waits below, folded away.
    const toggle = page.getByRole('button', { name: /^Not taking applications yet/ })
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await toggle.click()
    await expect(page.locator('#applications-not-yet-list')).toContainText('/f/sample-draft')
    await expectNoAxeFailures(page)

    await row.getByRole('link', { name: 'Read applications for Form at /f/sample-form' }).click()
    await expect(page).toHaveURL(/\/admin\/forms\/[0-9a-f-]{36}\/responses$/)
    await page.getByRole('link', { name: 'Back to applications' }).click()
    await expect(page).toHaveURL((url) => url.pathname === '/admin/applications')

    await table
      .getByRole('row')
      .filter({ hasText: '/f/sample-form' })
      .getByRole('button', { name: 'More for Form at /f/sample-form' })
      .click()
    await page.getByRole('menuitem', { name: 'Change the questions' }).click()
    await expect(page).toHaveURL(/\/admin\/forms\/[0-9a-f-]{36}$/)
    await page
      .getByRole('navigation', { name: 'You are here' })
      .getByRole('link', { name: 'Applications' })
      .click()
    await expect(page).toHaveURL((url) => url.pathname === '/admin/applications')

    // Opening applications for a role happens in a side panel, at the role's own address.
    await page.getByRole('button', { name: 'Open applications for a role' }).click()
    const panel = page.getByRole('dialog', { name: 'Open applications for a role' })
    await expect(panel).toBeVisible()
    await expectNoAxeFailures(page)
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

test('the apps page opens an app and registering in slide-overs, with nothing refused', async ({
  page,
  context,
}) => {
  // As the made-up chair, who may manage apps.
  await context.setExtraHTTPHeaders({ Cookie: `__Host-kinmeet_session=${APPS_SESSION_VALUE}` })
  await open(page, '/admin/apps')
  await expect(page.getByText('/.well-known/openid-configuration')).toBeVisible()
  await expectNoAxeFailures(page)

  await page.getByRole('button', { name: /Sample Mail/ }).click()
  const details = page.getByRole('dialog', { name: 'Sample Mail' })
  await expect(details.getByText('kmc_e2eMadeUpSampleClient0')).toBeVisible()
  await expect(details.getByRole('switch')).toBeChecked()
  await expect(page).toHaveURL(/[?&]app=/)
  await expectNoAxeFailures(page)
  await details.getByRole('tab', { name: 'Redirect URIs' }).click()
  await expect(details.getByText('Exact match only')).toBeVisible()
  await expectNoAxeFailures(page)
  await page.keyboard.press('Escape')
  await expect(details).toBeHidden()
  // Back on the row that opened it, not the top of the page.
  await expect(page.getByRole('button', { name: /Sample Mail/ })).toBeFocused()

  await page.getByRole('button', { name: 'Register an app' }).first().click()
  const register = page.getByRole('dialog', { name: 'Register an app' })
  await expect(register.getByRole('radio', { name: /Confidential/ })).toBeChecked()
  await expectNoAxeFailures(page)
  await register.getByRole('button', { name: 'Cancel' }).click()
  await expect(register).toBeHidden()
  await expect(page.getByRole('button', { name: 'Register an app' })).toBeFocused()
})

// Each draft page as a signed-in admin reads it (the founder, 16 December 2026): the page with a
// "Draft, not public" notice, asked not to be indexed, with the same scan. Visitors still get a
// 404 (the public-site tests). The all-ages promise stays a 404 until its copy is written.
for (const path of draftRoutes.filter((route) => route !== promisePage.path)) {
  test(`draft ${path} is readable by a signed-in admin, marked as a draft and not indexed`, async ({
    page,
  }) => {
    const response = await page.goto(path, { waitUntil: 'networkidle' })
    expect(response?.status()).toBe(200)
    expect(response?.headers()['x-robots-tag']).toContain('noindex')
    await expect(page.getByText('Draft, not public')).toBeVisible()
    await expect(page.locator('meta[name="robots"][content*="noindex"]')).toHaveCount(1)
    await expectNoAxeFailures(page)
  })
}

test('a draft page whose copy is not written stays a 404 even to a signed-in admin', async ({
  page,
}) => {
  expect(promisePage.published).toBe(false)
  const response = await page.goto(promisePage.path)
  expect(response?.status()).toBe(404)
})

// Someone already signed in who opens the sign-in page goes straight on, to where `next` asks
// if it is an admin page, otherwise to the admin's front page.
test('the sign-in page sends someone already signed in on to the admin', async ({ page }) => {
  const visits = [
    ['/sign-in', '/admin'],
    ['/sign-in?next=%2Fadmin%2Fpeople', '/admin/people'],
    ['/sign-in?next=https%3A%2F%2Fexample.org%2F', '/admin'],
  ] as const
  for (const [path, to] of visits) {
    const response = await page.request.get(path, { maxRedirects: 0 })
    expect(response.status(), path).toBe(303)
    expect(response.headers().location, path).toBe(to)
    // The redirect belongs to this session: it carries the P5 headers and is never cached.
    expect(response.headers()['cache-control'], path).toContain('no-store')
    expect(response.headers()['content-security-policy'], path).toContain("default-src 'self'")
  }
  // A problem to explain still shows the page, so the person can read it.
  const problem = await page.request.get('/sign-in?problem=expired', { maxRedirects: 0 })
  expect(problem.status()).toBe(200)
  // So does a registered app asking them to sign in again or to switch account.
  const authorise = encodeURIComponent('/oauth/authorize?client_id=sample-app&scope=openid')
  const again = await page.request.get(`/sign-in?next=${authorise}`, { maxRedirects: 0 })
  expect(again.status()).toBe(200)
})

test('the groups page opens a group beside the list, with its menus and boxes passing the scan (#395)', async ({
  page,
}) => {
  await open(page, '/admin/groups')
  const list = page.getByRole('navigation', { name: 'Groups and teams' })
  // The team that Sample Group sits inside, filtered to teams only.
  await list.getByRole('button', { name: 'Teams' }).click()
  await expect(list.getByRole('button', { name: 'Teams' })).toHaveAttribute('aria-pressed', 'true')
  await list.getByRole('link', { name: /^All group volunteers/ }).click()
  await expect(page).toHaveURL((url) => url.pathname.startsWith('/admin/groups/'))
  // The list keeps its filter, and marks the open team.
  await expect(list.getByRole('button', { name: 'Teams' })).toHaveAttribute('aria-pressed', 'true')
  await expect(list.getByRole('link', { name: /^All group volunteers/ })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await expect(page.getByRole('heading', { level: 2, name: 'All group volunteers' })).toBeVisible()
  await expectNoAxeFailures(page)

  // A local group inside it, with its people split into managers and members.
  await list.getByRole('button', { name: 'All' }).click()
  await list.getByRole('link', { name: /Sample Group.*In All group volunteers/ }).click()
  const people = page.getByRole('region', { name: 'People' })
  await expect(people.getByText('Test Ash')).toBeVisible()
  await people.getByRole('button', { name: /Actions for Test Ash/ }).click()
  await expect(page.getByRole('menuitem', { name: /Remove from Sample Group/ })).toBeVisible()
  await expectNoAxeFailures(page)
  await page.keyboard.press('Escape')

  // Choosing several shows a checkbox for each person and the bulk bar; nothing is changed.
  await people.getByRole('button', { name: 'Select several' }).click()
  await people.getByRole('checkbox', { name: 'Select Test Ash' }).check()
  await expect(page.getByRole('group', { name: 'Chosen people' })).toBeVisible()
  await expectNoAxeFailures(page)
  await people.getByRole('button', { name: 'Done' }).click()

  // The box for adding people.
  await people.getByRole('button', { name: 'Add people' }).click()
  await expect(page.getByRole('searchbox', { name: 'Find someone' })).toBeVisible()
  await expectNoAxeFailures(page)

  // On a phone the list steps aside while a group is open, and a link leads back to it.
  await page.setViewportSize({ width: 320, height: 640 })
  await expect(list).toBeHidden()
  await page.getByRole('link', { name: 'All groups and teams' }).click()
  await expect(page).toHaveURL((url) => url.pathname === '/admin/groups')
  await expect(list).toBeVisible()
  await expectNoAxeFailures(page)
})

test('the box for a new group or team passes the scan, and fills in the short name', async ({
  page,
}) => {
  await open(page, '/admin/groups')
  await page.getByRole('button', { name: 'Add a group or team' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add a group or team' })
  await dialog.getByRole('textbox', { name: /^Name/ }).fill('Sample Riverside')
  // The short name shows as a line, with a way to change it (E4).
  await expect(dialog.getByText('Its short name will be sample-riverside')).toBeVisible()
  await expectNoAxeFailures(page)
  await dialog.getByRole('button', { name: 'Change the short name' }).click()
  const short = dialog.getByRole('textbox', { name: 'Short name' })
  await expect(short).toBeFocused()
  await expect(short).toHaveValue('sample-riverside')
  await expectNoAxeFailures(page)
})

test("the overview's Add a group opens the box for a new group (D16)", async ({ page }) => {
  await open(page, '/admin')
  await page.getByRole('main').getByRole('link', { name: 'Add a group' }).click()
  await expect(page.getByRole('dialog', { name: 'Add a group or team' })).toBeVisible()
  await expect(page).toHaveURL((url) => url.pathname === '/admin/groups' && !url.search)
})

test('on the groups page, focus follows the keyboard to the group, the rename and the check before removing (#409)', async ({
  page,
}) => {
  // On a phone, where the list steps aside once a group opens.
  await page.setViewportSize({ width: 320, height: 640 })
  await open(page, '/admin/groups')
  const list = page.getByRole('navigation', { name: 'Groups and teams' })
  await list.getByRole('link', { name: /Sample Group.*In All group volunteers/ }).focus()
  await page.keyboard.press('Enter')
  const title = page.getByRole('heading', { level: 2, name: 'Sample Group' })
  await expect(title).toBeFocused()

  // Renaming takes focus to the name, and Escape gives it back to the pencil.
  const pencil = page.getByRole('button', { name: 'Rename Sample Group' })
  await pencil.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox', { name: /^Name/ })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(pencil).toBeFocused()

  // Choosing Remove in a person's menu puts focus on Keep, and Keep goes back to the menu button.
  const people = page.getByRole('region', { name: /People/ })
  const actions = people.getByRole('button', { name: 'Actions for Test Ash' })
  await actions.focus()
  await page.keyboard.press('Enter')
  await page.getByRole('menuitem', { name: /Remove from Sample Group/ }).focus()
  await page.keyboard.press('Enter')
  const keep = people.getByRole('button', { name: 'Keep' })
  await expect(keep).toBeFocused()
  await expect(people.getByText('Remove Test Ash from Sample Group?')).toBeVisible()
  await expectNoAxeFailures(page)
  await page.keyboard.press('Enter')
  await expect(actions).toBeFocused()

  // Back to the list: focus goes to the group's row there.
  await page.getByRole('link', { name: 'All groups and teams' }).focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL((url) => url.pathname === '/admin/groups')
  await expect(
    list.getByRole('link', { name: /Sample Group.*In All group volunteers/ }),
  ).toBeFocused()
})

// The admin data is read in the browser, so the server render must show the loading state, not
// the empty one: a list that says "There are no roles yet" before the real one arrives misleads,
// and Vue warns that the page it hydrated didn't match (D1).
const hydratedPages = [
  '/admin/applications',
  '/admin/directory',
  '/admin/directory/org-chart',
  '/admin/forms',
  '/admin/forms/reviews',
  FORM,
  `${FORM}/responses`,
  '/admin/groups',
  '/admin/groups/00000000-0000-4000-8000-0000000f0301',
  '/admin/hello',
  '/admin/people',
  '/admin/people/new',
  '/admin/roles',
  '/admin/roles/00000000-0000-4000-8000-0000000a0001',
  '/admin/safeguarding',
]
for (const path of hydratedPages) {
  test(`${path} hydrates without a mismatch (D1)`, async ({ page }) => {
    const mismatches: string[] = []
    page.on('console', (message) => {
      if (/hydration/i.test(message.text())) mismatches.push(message.text())
    })
    await open(page, path)
    expect(mismatches).toEqual([])
  })
}

test('the role editor asks before leaving with unsaved changes (D3)', async ({ page }) => {
  await open(page, '/admin/roles/00000000-0000-4000-8000-0000000a0001')
  const summary = page.getByRole('main').getByRole('textbox').first()
  await summary.fill(`${await summary.inputValue()} Made-up extra words.`)
  await page.getByRole('main').getByRole('link', { name: 'Back to volunteer roles' }).click()
  const dialog = page.getByRole('dialog', { name: 'Leave without saving?' })
  await expect(dialog).toBeVisible()
  await expectNoAxeFailures(page)
  await dialog.getByRole('button', { name: 'Stay on this page' }).click()
  await expect(page).toHaveURL((url) => url.pathname.startsWith('/admin/roles/0'))
  await page.getByRole('main').getByRole('link', { name: 'Back to volunteer roles' }).click()
  await page
    .getByRole('dialog', { name: 'Leave without saving?' })
    .getByRole('button', { name: 'Leave without saving' })
    .click()
  await expect(page).toHaveURL((url) => url.pathname === '/admin/roles')
})

test('a groups search that matches nothing has a way back to the whole list (D8)', async ({
  page,
}) => {
  await open(page, '/admin/groups')
  const search = page.getByRole('searchbox', { name: 'Search groups and teams' })
  await search.fill('nothing-matches-this')
  await page.getByRole('button', { name: 'Show every group and team' }).click()
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
  const list = page.getByRole('navigation', { name: 'Groups and teams' })
  await expect(list.getByRole('link', { name: /Sample Group/ }).first()).toBeVisible()
})
