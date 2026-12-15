import { expect, test } from '@playwright/test'
import en from '../../i18n/locales/en-GB.json' with { type: 'json' }
import { publishedRoles, roles } from '../../shared/forms/roles'
import { hasPage } from '../../shared/site-nav'

// The open roles list (plan 6.2, #301). The shell, axe and no-third-party
// specs load it from shared/routes.ts; this checks what it lists.
const titles: Record<string, { title: string }> = en.roles

test.describe('roles list', () => {
  test('has one main heading and a title that says what it is', async ({ page }) => {
    await page.goto('/roles')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(en.home.roles.title)
    await expect(page).toHaveTitle(`${en.home.roles.title} – Kinmeet`)
  })

  test('lists published roles only (Q3), each under its own heading', async ({ page }) => {
    await page.goto('/roles')
    const published = publishedRoles().map((role) => titles[role.slug]?.title)
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(published)
    const drafts = roles.filter((role) => !role.published)
    // Guards against the loop below passing on nothing. The day every role is published this
    // fails although the page is right: then drop the draft check.
    expect(drafts.length).toBeGreaterThan(0)
    for (const draft of drafts) {
      await expect(
        page.getByText(titles[draft.slug]?.title ?? draft.slug, { exact: true }),
      ).toHaveCount(0)
    }
  })

  test('links each role to its page', async ({ page }) => {
    await page.goto('/roles')
    const withPages = publishedRoles().filter((role) => hasPage(`/roles/${role.slug}`))
    expect(withPages.length).toBeGreaterThan(0)
    for (const role of withPages) {
      const name = en.home.roles.read_more_label.replace('{role}', titles[role.slug]?.title ?? '')
      await expect(page.getByRole('link', { name })).toHaveAttribute('href', `/roles/${role.slug}`)
    }
    await page
      .getByRole('link', {
        name: en.home.roles.read_more_label.replace('{role}', en.roles.trustee.title),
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
