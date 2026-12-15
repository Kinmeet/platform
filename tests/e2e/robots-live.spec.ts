import { expect, test } from '@playwright/test'
import { NEVER_INDEXED } from '../../shared/indexing'
import { accessRoutes, draftRoutes, publicRoutes, storedFormExample } from '../../shared/routes'

// What search engines see on live (D-14, #198): this runs against a local Worker with
// KINMEET_ENV=live (tests/e2e/live.ts). Public pages may be indexed; form result pages, the
// admin, the helper, the API and sign-in never are, and pages not published yet still answer 404.
const neverIndexed = (path: string) => NEVER_INDEXED.some((prefix) => path.startsWith(prefix))
const indexedRoutes = publicRoutes.filter(({ path }) => !neverIndexed(path))

test.describe('search engines on live', () => {
  test('have public pages to index', () => {
    expect(indexedRoutes.map(({ path }) => path)).toContain('/')
  })

  for (const { path } of indexedRoutes) {
    test(`may index ${path}`, async ({ page }) => {
      const response = await page.goto(path)
      expect(response?.status()).toBe(200)
      const header = response?.headers()['x-robots-tag'] ?? ''
      expect(header).toMatch(/^index, follow\b/)
      const meta = page.locator('meta[name="robots"]')
      await expect(meta).toHaveCount(1)
      await expect(meta).toHaveAttribute('content', /^index, follow\b/)
      // The security headers are still sent on an indexed page.
      const headers = response!.headers()
      expect(headers['content-security-policy']).toContain("default-src 'self'")
      expect(headers['strict-transport-security']).toContain('preload')
      expect(headers['referrer-policy']).toBe('no-referrer')
    })
  }

  for (const path of ['/sign-in', storedFormExample, ...accessRoutes]) {
    test(`are told not to index ${path}`, async ({ request }) => {
      const response = await request.get(path, { maxRedirects: 0 })
      expect(response.headers()['x-robots-tag']).toBe('noindex, nofollow')
    })
  }

  test('are told not to index the API', async ({ request }) => {
    const response = await request.get(`/api${storedFormExample}`)
    expect(response.headers()['x-robots-tag']).toBe('noindex, nofollow')
  })

  for (const path of draftRoutes) {
    test(`still get a 404 for ${path}, which isn’t published`, async ({ request }) => {
      const response = await request.get(path)
      expect(response.status()).toBe(404)
    })
  }

  test('are let into public pages by robots.txt, and kept out of the rest', async ({ request }) => {
    const response = await request.get('/robots.txt')
    expect(response.status()).toBe(200)
    expect(response.headers()['content-type']).toContain('text/plain')
    expect(response.headers()['content-security-policy']).toContain("default-src 'self'")
    const lines = (await response.text()).split('\n').map((line) => line.trim())
    expect(lines).toContain('User-agent: *')
    expect(lines).not.toContain('Disallow: /')
    const disallowed = lines.filter((line) => line.startsWith('Disallow:'))
    expect(disallowed.sort()).toEqual(NEVER_INDEXED.map((path) => `Disallow: ${path}`).sort())
  })
})
