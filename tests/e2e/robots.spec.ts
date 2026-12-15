import { expect, test } from '@playwright/test'
import { storedFormExample, publicRoutes } from '../../shared/routes'

// Staging, every Preview and local runs are never indexed (D-14, #198). They run the same build
// as live, but KINMEET_ENV isn't `live`, so @nuxtjs/robots sends the header and meta tag on every
// page and serves a robots.txt that disallows everything. robots-live.spec.ts covers live.
test.describe('search engines away from live', () => {
  for (const { path } of publicRoutes) {
    test(`are told not to index ${path}`, async ({ page }) => {
      const response = await page.goto(path)
      expect(response?.headers()['x-robots-tag']).toBe('noindex, nofollow')
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
        'content',
        'noindex, nofollow',
      )
    })
  }

  test('are told not to index a stored form', async ({ request }) => {
    const response = await request.get(storedFormExample)
    expect(response.status()).toBe(200)
    expect(response.headers()['x-robots-tag']).toBe('noindex, nofollow')
  })

  test('are told not to index the API', async ({ request }) => {
    const response = await request.get(`/api${storedFormExample}`)
    expect(response.headers()['x-robots-tag']).toBe('noindex, nofollow')
  })

  test('are told not to index a page that isn’t found', async ({ request }) => {
    const response = await request.get('/no-such-page')
    expect(response.status()).toBe(404)
    expect(response.headers()['x-robots-tag']).toBe('noindex, nofollow')
  })

  test('are kept out of the whole site by robots.txt', async ({ request }) => {
    const response = await request.get('/robots.txt')
    expect(response.status()).toBe(200)
    expect(response.headers()['content-type']).toContain('text/plain')
    const lines = (await response.text()).split('\n').map((line) => line.trim())
    expect(lines).toContain('User-agent: *')
    expect(lines).toContain('Disallow: /')
    expect(lines.filter((line) => line.startsWith('Allow:'))).toEqual([])
  })

  test('robots.txt carries the security headers', async ({ request }) => {
    const response = await request.get('/robots.txt')
    const headers = response.headers()
    expect(headers['content-security-policy']).toContain("default-src 'self'")
    expect(headers['x-content-type-options']).toBe('nosniff')
  })
})
