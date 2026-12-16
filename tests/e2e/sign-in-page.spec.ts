import { expect, test } from '@playwright/test'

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

// Every sign-in page sits in the same framed panel (the `sign-in` layout): one heading, the
// wordmark as the way home, and nothing wider than the screen, down to a 320px phone.
const signInPages = [
  '/sign-in',
  '/sign-in-link',
  '/passkey/enrol',
  '/passkey/confirm',
  '/oauth/blocked',
]

for (const path of signInPages) {
  test(`${path} sits in the sign-in panel with a way home`, async ({ page }) => {
    await page.goto(path)
    const main = page.getByRole('main')
    await expect(main.locator('.sign-in-shell')).toBeVisible()
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
    await expect(main.getByRole('link', { name: 'Kinmeet', exact: true })).toHaveAttribute(
      'href',
      '/',
    )
  })

  test(`${path} fits a 320px screen`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 })
    await page.goto(path)
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBe(0)
  })
}

test('the passkey comes first, then the email link, then Kinmeet mail', async ({ page }) => {
  await page.goto('/sign-in')
  const ways = page
    .getByRole('main')
    .getByRole('button')
    .or(page.getByRole('main').getByRole('link'))
  const names = await ways.allInnerTexts()
  const passkey = names.findIndex((name) => name.includes('Sign in with your passkey'))
  const email = names.findIndex((name) => name.includes('Email me a link'))
  const mail = names.findIndex((name) => name.includes('Sign in through Kinmeet mail'))
  expect(passkey).toBeGreaterThanOrEqual(0)
  expect(email).toBeGreaterThan(passkey)
  expect(mail).toBeGreaterThan(email)
})
