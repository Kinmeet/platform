import { expect, test } from '@playwright/test'
import en from '../../i18n/locales/en-GB.json' with { type: 'json' }
import { HELLO_ADDRESS } from '../../shared/contact'
import { publicRoutes, storedFormExample, type PublicRoute } from '../../shared/routes'

// Plan 17.2, "No JS fallback" (INF-06): every public page is readable with JavaScript off,
// and every form page says it needs JavaScript rather than showing nothing. Runs in the
// `no-javascript` project (playwright.config.ts), which turns scripts off in the browser.
const routes: readonly PublicRoute[] = [...publicRoutes, { path: storedFormExample, form: true }]

// Pages that offer an address to write to instead (ADR-0018) say so in their noscript text.
const contactFor: Readonly<Record<string, string>> = { '/say-hello': HELLO_ADDRESS }

function noscriptText(path: string): string {
  const contact = contactFor[path]
  return contact
    ? en.forms.fill.noscript_email.replace('{address}', contact)
    : en.forms.fill.noscript
}

for (const route of routes) {
  test(`${route.path} renders its content with JavaScript off`, async ({ page, baseURL }) => {
    // With scripts off nothing should reach another origin, Turnstile included; block it anyway.
    const ownOrigin = new URL(baseURL!).origin
    const otherOrigins: string[] = []
    await page.route('**/*', (request) => {
      const url = new URL(request.request().url())
      if (url.protocol === 'data:' || url.origin === ownOrigin) return request.continue()
      otherOrigins.push(url.origin)
      return request.abort('blockedbyclient')
    })

    const response = await page.goto(route.path)
    expect(response?.status()).toBe(200)
    const heading = page.getByRole('heading', { level: 1 })
    await expect(heading).toBeVisible()
    await expect(heading).not.toHaveText('')
    await expect(page.getByRole('main')).not.toBeEmpty()

    // A browser shows a noscript's contents only with scripts off, so this also proves the
    // project really has JavaScript off.
    const noscript = page.getByText(noscriptText(route.path), { exact: true })
    if (route.form) await expect(noscript).toBeVisible()
    else await expect(noscript).toHaveCount(0)
    expect(otherOrigins).toEqual([])
  })
}

// The email link's token is after `#`, so only the browser can read it. Until it has, the page
// must not offer "Ask for a new link" (a quick tap would leave a working link unused) nor say
// to press a button that isn't there. With scripts off it says the link needs JavaScript and
// links back to the sign-in page instead (ADR-0018's pattern for forms).
test('the email link page says it needs JavaScript and offers a way back', async ({ page }) => {
  await page.goto(`/sign-in-link#${'made-up-email-link-token-'.padEnd(43, 'x')}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(en.signInLink.title)
  await expect(page.getByText(en.signInLink.noscript, { exact: true })).toBeVisible()
  await expect(
    page.getByRole('link', { name: en.signInLink.noscriptLink, exact: true }),
  ).toHaveAttribute('href', '/sign-in')
  await expect(page.getByText('Press the button to finish signing in')).toHaveCount(0)
  await expect(page.getByRole('link', { name: en.signInLink.again })).toHaveCount(0)
  await expect(page.getByRole('button', { name: en.signInLink.button, exact: true })).toHaveCount(0)
})
