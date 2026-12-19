import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { watchPage, type PageProblems } from './helpers'
import { SESSION_VALUE } from './signed-in'

// The lead's casework page (design D, the founder, 16 December 2026), on the signed-in Worker.
// The seeded person is not the safeguarding lead and the local Worker has no safeguarding key, so
// the safeguarding API is answered here with made-up items: this checks the page, its slide-over,
// the passkey gate and the scan, not the store (the unit tests cover that). Nothing may load from
// another origin, break the content security policy or throw.
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
const NOW = Math.floor(Date.UTC(2026, 11, 16, 13) / 1000)
const DAY = 24 * 60 * 60

const items = [
  { id: 'hi_madeup3', handedOverAt: NOW - DAY, opened: false, status: 'new', lastNoteAt: null },
  {
    id: 'hi_madeup2',
    handedOverAt: NOW - 5 * DAY,
    opened: true,
    status: 'handling',
    lastNoteAt: NOW - 4 * DAY,
  },
  {
    id: 'hi_madeup1',
    handedOverAt: NOW - 14 * DAY,
    opened: true,
    status: 'closed',
    lastNoteAt: NOW - 13 * DAY,
  },
]
const numbers = {
  from: Date.UTC(2026, 9, 1) / 1000,
  to: Date.UTC(2027, 0, 1) / 1000,
  passedOn: 3,
  open: 2,
  closed: 1,
}
const opened = {
  id: 'hi_madeup3',
  sourceForm: 'form',
  content: JSON.stringify({
    form: 'say-hello',
    version: 2,
    address: 'sample.person@example.org',
    answers: [
      {
        question: 'What would you like to say?',
        answer:
          'A made-up message: something at the Sample Group walk has stayed with me, and I would like to talk it through privately. It is not urgent.',
      },
    ],
    review_comments: [
      { reviewer: 'Test Reviewer', stage: 'first look', comment: 'Asked to speak privately.' },
    ],
  }),
  receivedAt: NOW - DAY - 600,
  handedOverAt: NOW - DAY,
  handedOverBy: { id: 'mail:test-reviewer', name: 'Test Reviewer' },
  status: 'new',
  notes: [],
}

let problems: PageProblems

test.beforeEach(async ({ page, context, baseURL }) => {
  await context.setExtraHTTPHeaders({ Cookie: `__Host-kinmeet_session=${SESSION_VALUE}` })
  const own = new URL(baseURL!).origin
  problems = await watchPage(page, new Set([own]), own)
})

test.afterEach(() => {
  expect.soft(problems.thirdPartyRequests, 'requests to other origins').toEqual([])
  expect.soft(problems.cspViolations, 'content security policy violations').toEqual([])
  expect.soft(problems.pageErrors, 'script errors').toEqual([])
})

async function asLead(page: Page, { fresh = true } = {}) {
  await page.route('**/api/admin/me', async (route) => {
    const real = await route.fetch()
    const body = (await real.json()) as { permissions: string[] }
    await route.fulfill({
      json: {
        ...body,
        permissions: [...body.permissions, 'safeguarding.read'],
        safeguardingUnopened: 1,
      },
    })
  })
  await page.route('**/api/admin/safeguarding', (route) =>
    fresh
      ? route.fulfill({ json: { ok: true, items, numbers } })
      : route.fulfill({
          status: 403,
          json: { statusCode: 403, data: { ok: false, error: 'step_up_required' } },
        }),
  )
  await page.route('**/api/admin/safeguarding/hi_madeup3', (route) =>
    route.fulfill({ json: { ok: true, item: opened } }),
  )
}

async function expectNoAxeFailures(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  expect(
    results.violations.map((v) => ({ rule: v.id, targets: v.nodes.map((n) => n.target) })),
  ).toEqual([])
}

test('before the passkey check, the lead sees a gate with the count and nothing else', async ({
  page,
}) => {
  await asLead(page, { fresh: false })
  await page.goto('/admin/safeguarding', { waitUntil: 'networkidle' })
  await expect(page.getByRole('heading', { name: '1 item not yet opened' })).toBeVisible()
  // The re-check opens on this page (#377), not a link away.
  await expect(page.getByRole('button', { name: "Confirm it's you" })).toBeVisible()
  await expect(page.getByRole('table')).toHaveCount(0)
  await expectNoAxeFailures(page)
})

test('the list shows open items, filters by status in the address, and passes the scan', async ({
  page,
}) => {
  await asLead(page)
  await page.goto('/admin/safeguarding', { waitUntil: 'networkidle' })
  await expect(page.getByRole('heading', { name: '1 new, 1 being handled' })).toBeVisible()
  await expect(page.getByRole('row')).toHaveCount(3)
  await expect(page.getByText(/What the board sees for October to December 2026/)).toBeVisible()
  await expectNoAxeFailures(page)

  await page.getByRole('button', { name: '1 Closed', exact: true }).click()
  await expect(page).toHaveURL(/show=closed/)
  await expect(page.getByRole('row')).toHaveCount(2)
  await expect(page.getByRole('button', { name: 'Open item 1' })).toBeVisible()
})

test('an item opens in a slide-over, can be hidden, takes a status and a note, and closes', async ({
  page,
}) => {
  await asLead(page)
  const sent: { path: string; body: unknown }[] = []
  await page.route('**/api/admin/safeguarding/hi_madeup3/*', async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    sent.push({ path: new URL(route.request().url()).pathname, body })
    if (route.request().url().endsWith('/status'))
      return route.fulfill({ json: { ok: true, status: body.status } })
    return route.fulfill({
      json: {
        ok: true,
        note: {
          id: 'n1',
          text: body.text,
          addedAt: NOW,
          addedBy: { id: 'mail:e2e-test-organiser', name: 'Test Organiser' },
        },
      },
    })
  })
  await page.goto('/admin/safeguarding', { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: 'Open item 3' }).click()
  const panel = page.getByRole('dialog')
  await expect(panel.getByText(/A made-up message/)).toBeVisible()
  await expectNoAxeFailures(page)

  await panel.getByRole('button', { name: 'Hide from screen' }).click()
  await expect(panel.getByText(/A made-up message/)).toHaveCount(0)
  await panel.getByRole('button', { name: 'Show it again' }).click()

  await panel.getByRole('button', { name: 'Being handled' }).click()
  await expect(panel.getByRole('button', { name: 'Being handled' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await panel.getByRole('button', { name: 'Add note' }).click()
  await expect(panel.getByText('Write the note first.')).toBeVisible()
  await expect(panel.getByLabel('Add a note')).toBeFocused()
  await panel.getByLabel('Add a note').fill('Made-up note: replied by email.')
  await panel.getByRole('button', { name: 'Add note' }).click()
  await expect(panel.getByText('Made-up note: replied by email.')).toBeVisible()
  expect(sent).toEqual([
    { path: '/api/admin/safeguarding/hi_madeup3/status', body: { status: 'handling' } },
    {
      path: '/api/admin/safeguarding/hi_madeup3/notes',
      body: { text: 'Made-up note: replied by email.' },
    },
  ])

  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // Focus goes back to the button the item was opened from.
  await expect(page.getByRole('button', { name: 'Open item 3' })).toBeFocused()
  await expect(page.getByText(/A made-up message/)).toHaveCount(0)
})
