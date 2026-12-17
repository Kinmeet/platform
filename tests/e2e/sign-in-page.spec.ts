import { expect, test } from '@playwright/test'
import { publicRoutes } from '../../shared/routes'
import { allowedOrigins, watchPage } from './helpers'

// The Kinmeet mail sign-in on /sign-in must be a link, not a form. The server
// answers /api/auth/sign-in with a redirect to Kinmeet mail, on another
// origin, and the CSP's form-action 'self' makes the browser block a form
// whose redirect leaves this origin: the button then did nothing at all.
test('signing in through Kinmeet mail is a link the CSP lets through', async ({ page }) => {
  const response = await page.goto('/sign-in')
  expect(response?.headers()['content-security-policy']).toContain("form-action 'self'")

  const link = page.getByRole('link', { name: 'Sign in through Kinmeet mail' })
  await expect(link).toHaveAttribute('href', '/api/auth/sign-in')
  await expect(page.locator('form[action^="/api/auth/sign-in"]')).toHaveCount(0)
})

test('the Kinmeet mail link keeps where to go back to', async ({ page }) => {
  await page.goto('/sign-in?next=%2Fadmin%2Fpeople')
  await expect(page.getByRole('link', { name: 'Sign in through Kinmeet mail' })).toHaveAttribute(
    'href',
    '/api/auth/sign-in?next=%2Fadmin%2Fpeople',
  )
})

// Every sign-in page sits in the same framed panel (the `sign-in` layout, #364): the sticker
// saying who it is for, one heading, and the wordmark as the way home. The site shell spec
// covers its landmarks, skip link and 320px reflow.
const signInPages = publicRoutes.filter((route) => route.signIn).map((route) => route.path)

test('the sign-in layout covers every sign-in page', () => {
  expect([...signInPages].sort()).toEqual(
    ['/oauth/blocked', '/passkey/confirm', '/passkey/enrol', '/sign-in', '/sign-in-link'].sort(),
  )
})

for (const path of signInPages) {
  test(`${path} sits in the sign-in panel with a way home`, async ({ page }) => {
    await page.goto(path)
    const main = page.getByRole('main')
    await expect(main.getByText('For volunteers')).toBeVisible()
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
    await expect(main.getByRole('link', { name: 'Kinmeet', exact: true })).toHaveAttribute(
      'href',
      '/',
    )
    // A way back that says what it is, not only the wordmark (#398).
    await expect(
      page
        .getByRole('contentinfo')
        .getByRole('link', { name: 'Back to the Kinmeet website', exact: true }),
    ).toHaveAttribute('href', '/')
  })
}

test('on a phone the heading sits above the way in', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('/sign-in')
  const heading = await page.getByRole('heading', { level: 1 }).boundingBox()
  const passkey = await page
    .getByRole('button', { name: 'Sign in with your passkey' })
    .boundingBox()
  expect(heading && passkey && heading.y + heading.height <= passkey.y).toBe(true)
})

// A Kinmeet mail sign-in that did not work comes back with `?problem=`. Its message is an
// alert with an icon, drawn on the server, so this also checks that the icon's markup passes
// the CSP (an empty style attribute did not, #364). An unknown code gets the general words.
for (const [code, words] of [
  ['refused', "Kinmeet mail didn't confirm who you are"],
  ['not-a-code', "Kinmeet mail didn't confirm who you are"],
  ['no_role', "Your account doesn't have a role here yet"],
] as const) {
  test(`a Kinmeet mail problem (${code}) is shown above the way in, within the policy`, async ({
    page,
    baseURL,
  }) => {
    const route = publicRoutes.find((entry) => entry.path === '/sign-in')!
    const problems = await watchPage(
      page,
      allowedOrigins(route, baseURL!),
      new URL(baseURL!).origin,
    )
    await page.goto(`/sign-in?problem=${code}`)
    const message = page.getByText(words)
    await expect(message).toBeVisible()
    await expect(page.getByText("We couldn't sign you in")).toBeVisible()
    const messageBox = await message.boundingBox()
    const passkey = await page
      .getByRole('button', { name: 'Sign in with your passkey' })
      .boundingBox()
    expect(messageBox && passkey && messageBox.y < passkey.y).toBe(true)
    expect(problems.cspViolations).toEqual([])
    expect(problems.pageErrors).toEqual([])
  })
}

// Guards the order the page already had: the passkey first, then the email link, then mail.
test('the passkey comes first, then the email link, then Kinmeet mail', async ({ page }) => {
  await page.goto('/sign-in')
  const main = page.getByRole('main')
  const names = await main.getByRole('button').or(main.getByRole('link')).allInnerTexts()
  const passkey = names.findIndex((name) => name.includes('Sign in with your passkey'))
  const email = names.findIndex((name) => name.includes('Email me a link'))
  const mail = names.findIndex((name) => name.includes('Sign in through Kinmeet mail'))
  expect(passkey).toBeGreaterThanOrEqual(0)
  expect(email).toBeGreaterThan(passkey)
  expect(mail).toBeGreaterThan(email)
})

// Nuxt UI cuts a long button label off with "…". On a 320px phone the sign-in buttons' words
// wrap onto a second line instead, so each says in full what it does (WCAG 1.4.10).
test('the sign-in buttons show their whole label on a narrow phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 })
  await page.goto('/sign-in')
  const main = page.getByRole('main')
  for (const control of [
    main.getByRole('button', { name: 'Sign in with your passkey' }),
    main.getByRole('link', { name: 'Sign in through Kinmeet mail' }),
  ]) {
    const drawn = await control.evaluate((element) => {
      const label = element.querySelector('[data-slot="label"]')
      if (!label) return null
      return {
        overflow: getComputedStyle(label).textOverflow,
        cut: label.scrollWidth > label.clientWidth,
        // A link drawn as a button has no link underline running through its words.
        underline: getComputedStyle(element).textDecorationLine,
        // The button wraps inside its column rather than growing past the screen's edge.
        inside: element.getBoundingClientRect().right <= document.documentElement.clientWidth,
      }
    })
    expect(drawn).toEqual({ overflow: 'clip', cut: false, underline: 'none', inside: true })
  }
})

// The email link's token is after `#`, so only the browser can read it. Until it has, the page
// the server sent must not offer "Ask for a new link", or a quick tap leaves a working link
// unused. Scripts are off here, so this is the page as it arrives.
test('the email link page offers no new link before it has read the link', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false })
  const page = await context.newPage()
  await page.goto(`/sign-in-link#${'made-up-email-link-token-'.padEnd(43, 'x')}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in with your link')
  await expect(page.getByRole('link', { name: 'Ask for a new link' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0)
  await context.close()
})
