import { expect, test } from '@playwright/test'
import en from '../../i18n/locales/en-GB.json' with { type: 'json' }
import { seededDrafts, seededRoles, seededTrustee } from './seeded-roles'

// The open roles list (plan 6.2, #301). The shell, axe and no-third-party
// specs load it from shared/routes.ts; this checks what it lists, which the admin sets (ADR-0020).
const shown = seededRoles.filter((role) => role.status !== 'draft')

test.describe('roles list', () => {
  test('has one main heading and a title that says what it is', async ({ page }) => {
    await page.goto('/roles')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(en.home.roles.title)
    await expect(page).toHaveTitle(`${en.home.roles.title} – Kinmeet`)
  })

  // A link preview shows the description whole, so it stands on its own and is short (A24).
  test('has a description that fits a link preview', async ({ page }) => {
    await page.goto('/roles')
    const description = page.locator('head meta[name="description"]')
    await expect(description).toHaveAttribute('content', en.roles_page.description)
    expect(en.roles_page.description.length).toBeLessThanOrEqual(155)
  })

  test('lists listed and open roles only (Q3), each under its own heading', async ({ page }) => {
    await page.goto('/roles')
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(
      shown.map((role) => role.text.title),
    )
    // Guards against the loop below passing on nothing.
    expect(seededDrafts.length).toBeGreaterThan(0)
    for (const draft of seededDrafts) {
      await expect(page.getByText(draft.text.title, { exact: true })).toHaveCount(0)
    }
  })

  test('links each role to its page', async ({ page }) => {
    await page.goto('/roles')
    const withPages = shown.filter((role) => role.status === 'open')
    expect(withPages.length).toBeGreaterThan(0)
    for (const role of withPages) {
      const name = en.home.roles.read_more_label.replace('{role}', role.text.title)
      await expect(page.getByRole('link', { name })).toHaveAttribute('href', `/roles/${role.slug}`)
    }
    await page
      .getByRole('link', {
        name: en.home.roles.read_more_label.replace('{role}', seededTrustee.text.title),
      })
      .click()
    await expect(page).toHaveURL(/\/roles\/trustee$/)
  })

  test('is where the header links Roles to', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('banner').getByRole('link', { name: en.site.nav.roles }).click()
    await expect(page).toHaveURL(/\/roles$/)
  })
})
