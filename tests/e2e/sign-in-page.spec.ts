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
