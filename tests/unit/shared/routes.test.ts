import { describe, expect, it } from 'vitest'
import { privacyPage } from '../../../shared/pages/privacy'
import { accessibilityPage } from '../../../shared/pages/accessibility'
import { promisePage } from '../../../shared/pages/promise'
import { dataPage } from '../../../shared/pages/data'
import { aboutPage } from '../../../shared/pages/about'
import {
  accessRoutes,
  buildPublicRoutes,
  crossesFormBoundary,
  isFormRoute,
  draftablePages,
  draftRoutes,
  exampleOpenRoles,
  publicRoutes,
  ROLE_APPLY_PAGE,
  ROLE_PAGE,
  storedFormExample,
} from '../../../shared/routes'
import { footerNav, hasPage } from '../../../shared/site-nav'

// Every page must be listed in shared/routes.ts, as a public route (loaded
// by the no-third-party and accessibility tests), an Access route (checked
// to refuse without an Access token) or a draft route (checked to be a 404). The glob is resolved when the test is
// built, so this works inside workerd without file system access.
const pageFiles = Object.keys(import.meta.glob('../../../app/pages/**/*.vue'))
const listedPaths = [
  ...publicRoutes.map((route) => route.path),
  ...accessRoutes,
  ...draftRoutes,
  storedFormExample,
]

/**
 * Turns a page file name into its route pattern, e.g. groups/[slug].vue → /groups/:slug, and an
 * optional parameter, groups/[[id]].vue, into /groups/:id? (it matches /groups too).
 */
function routePattern(file: string): string {
  const path = file
    .replace(/^.*\/app\/pages/, '')
    .replace(/\.vue$/, '')
    .replace(/\/index$/, '')
    .replace(/\[\.\.\.[^\]]+\]/g, '*')
    .replace(/\[\[([^\]]+)\]\]/g, ':$1?')
    .replace(/\[([^\]]+)\]/g, ':$1')
  return path || '/'
}

function matches(pattern: string, path: string): boolean {
  const source = pattern
    .split('/')
    .slice(1)
    .map((part) => {
      if (part === '*') return '/.+'
      if (part.startsWith(':') && part.endsWith('?')) return '(?:/[^/]+)?'
      if (part.startsWith(':')) return '/[^/]+'
      return `/${part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`
    })
    .join('')
  return new RegExp(`^${source || '/'}$`).test(path)
}

describe('route list', () => {
  it('finds the page files', () => {
    expect(pageFiles.length).toBeGreaterThan(0)
  })

  it('turns page file names into route patterns', () => {
    expect(routePattern('../../../app/pages/index.vue')).toBe('/')
    expect(routePattern('../../../app/pages/about.vue')).toBe('/about')
    expect(routePattern('../../../app/pages/groups/index.vue')).toBe('/groups')
    expect(routePattern('../../../app/pages/groups/[slug].vue')).toBe('/groups/:slug')
    expect(routePattern('../../../app/pages/[...path].vue')).toBe('/*')
    expect(routePattern('../../../app/pages/groups/[[id]].vue')).toBe('/groups/:id?')
    expect(matches('/groups/:id?', '/groups')).toBe(true)
    expect(matches('/groups/:id?', '/groups/sample')).toBe(true)
    expect(matches('/groups/:id?', '/groups/sample/more')).toBe(false)
  })

  it('lists every page in shared/routes.ts', () => {
    const missing = pageFiles
      .map(routePattern)
      .filter((pattern) => !listedPaths.some((path) => matches(pattern, path)))
    expect(missing, 'add these pages to shared/routes.ts').toEqual([])
  })

  it('has a page for every listed route', () => {
    const patterns = pageFiles.map(routePattern)
    const stale = listedPaths.filter((path) => !patterns.some((pattern) => matches(pattern, path)))
    expect(stale, 'remove these routes or add their pages').toEqual([])
  })

  it('lists each route once, and never as more than one of public, Access and draft', () => {
    expect(new Set(listedPaths).size).toBe(listedPaths.length)
  })
  // The no-third-party test doesn't check Turnstile on arrival for these
  // routes, so each one needs a spec that reaches its spam check step and
  // asserts Turnstile loads there (Nadia, #81; Kit, #85). Today that's only
  // the apply flow, covered by tests/e2e/apply.spec.ts. A new route here
  // fails this test until its spec exists and the list below is updated.
  it('waits to load the spam check only on routes with a spec for the later step', () => {
    const later = publicRoutes
      .filter((route) => route.spamCheckOnLoad === false)
      .map((route) => route.path)
    expect(later).toEqual(exampleOpenRoles.map((role) => `/roles/${role.slug}/apply`))
  })

  it('waits to load the spam check only on form routes', () => {
    const notForms = publicRoutes.filter((route) => route.spamCheckOnLoad === false && !route.form)
    expect(notForms).toEqual([])
  })
})

/** The routes with only the draftable page at `path` published, if any (#149). */
function build(path?: string) {
  return buildPublicRoutes({
    roles: exampleOpenRoles,
    pages: draftablePages.map((page) => ({ path: page.path, published: page.path === path })),
  })
}

// Each module in shared/pages/ exports one page object. The glob is resolved
// when the test is built, as above.
const pageModules = import.meta.glob<Record<string, unknown>>('../../../shared/pages/*.ts', {
  eager: true,
})

describe('draftable pages', () => {
  it('lists every page in shared/pages/, so none can be forgotten', () => {
    const pages = Object.values(pageModules).flatMap((module) =>
      Object.values(module).filter(
        (value) => typeof value === 'object' && value !== null && 'published' in value,
      ),
    )
    expect(pages.length).toBeGreaterThan(0)
    expect(new Set(pages)).toEqual(new Set(draftablePages))
  })

  it('makes each unpublished page a draft route, and nothing else', () => {
    expect(draftRoutes).toEqual(
      draftablePages.filter((page) => !page.published).map((page) => page.path),
    )
  })

  it('makes each published page a public route', () => {
    for (const page of draftablePages.filter((page) => page.published)) {
      expect(publicRoutes).toContainEqual({ path: page.path, form: false })
    }
  })
})

// The all-ages promise (#77) is built but not published until its copy is
// agreed. Publishing it is one flag, and these show what that flag does.
describe('all-ages promise page', () => {
  it('is a draft while unpublished, so its links stay hidden', () => {
    expect(promisePage.published).toBe(false)
    expect(draftRoutes).toContain(promisePage.path)
    expect(hasPage(promisePage.path)).toBe(false)
  })

  it('becomes a public route once published, so the end-to-end checks load it', () => {
    const routes = build(promisePage.path)
    expect(routes).toContainEqual({ path: promisePage.path, form: false })
    expect(hasPage(promisePage.path, routes)).toBe(true)
  })

  it('keeps every other route the same either way', () => {
    const published = build(promisePage.path)
    expect(published.filter((route) => route.path !== promisePage.path)).toEqual(build())
  })
})

// The privacy notice (#144) waits for the founder's M1 review. Publishing it
// is one flag, which also shows the footer and say hello links to it.
describe('privacy notice page', () => {
  it('is a draft while unpublished, so its links stay hidden', () => {
    expect(privacyPage.published).toBe(false)
    expect(draftRoutes).toContain(privacyPage.path)
    expect(hasPage(privacyPage.path)).toBe(false)
  })

  it('becomes a public route once published, so the end-to-end checks load it', () => {
    const routes = build(privacyPage.path)
    expect(routes).toContainEqual({ path: privacyPage.path, form: false })
    expect(hasPage(privacyPage.path, routes)).toBe(true)
  })

  it('keeps every other route the same either way', () => {
    const published = build(privacyPage.path)
    expect(published.filter((route) => route.path !== privacyPage.path)).toEqual(build())
  })
})

// The accessibility statement (#145) waits for the founder's M1 review.
// Publishing it is one flag, which also shows its footer link.
describe('accessibility statement page', () => {
  it('is a draft while unpublished, so its footer link stays hidden', () => {
    expect(accessibilityPage.published).toBe(false)
    expect(draftRoutes).toContain(accessibilityPage.path)
    expect(hasPage(accessibilityPage.path)).toBe(false)
  })

  it('becomes a public route once published, so the end-to-end checks load it', () => {
    const routes = build(accessibilityPage.path)
    expect(routes).toContainEqual({ path: accessibilityPage.path, form: false })
    expect(hasPage(accessibilityPage.path, routes)).toBe(true)
  })

  it('keeps every other route the same either way', () => {
    const published = build(accessibilityPage.path)
    expect(published.filter((route) => route.path !== accessibilityPage.path)).toEqual(build())
  })

  it('is the page the footer links to', () => {
    expect(footerNav.find((link) => link.id === 'accessibility')?.path).toBe(accessibilityPage.path)
  })
})

// How we handle data (#302) is generated from the purposes registry and waits for the founder's
// M1 review with the privacy notice. The notice has its own page, /privacy (plan 6.2).
describe('how we handle data page', () => {
  it('is a draft while unpublished, so its footer link stays hidden', () => {
    expect(dataPage.published).toBe(false)
    expect(draftRoutes).toContain(dataPage.path)
    expect(hasPage(dataPage.path)).toBe(false)
  })

  it('becomes a public route once published, so the end-to-end checks load it', () => {
    const routes = build(dataPage.path)
    expect(routes).toContainEqual({ path: dataPage.path, form: false })
    expect(hasPage(dataPage.path, routes)).toBe(true)
  })

  it('keeps every other route the same either way', () => {
    const published = build(dataPage.path)
    expect(published.filter((route) => route.path !== dataPage.path)).toEqual(build())
  })

  it('is a different page from the privacy notice, and each has its own footer link', () => {
    expect(privacyPage.path).toBe('/privacy')
    expect(dataPage.path).toBe('/how-we-handle-data')
    expect(footerNav.find((link) => link.id === 'privacy')?.path).toBe(privacyPage.path)
    expect(footerNav.find((link) => link.id === 'data')?.path).toBe(dataPage.path)
  })
})

// The About page (#304) waits for the founder's M1 review to agree its words.
// Publishing it is one flag, which also shows its footer link.
describe('about page', () => {
  it('is a draft while unpublished, so its footer link stays hidden', () => {
    expect(aboutPage.published).toBe(false)
    expect(draftRoutes).toContain(aboutPage.path)
    expect(hasPage(aboutPage.path)).toBe(false)
  })

  it('becomes a public route once published, so the end-to-end checks load it', () => {
    const routes = build(aboutPage.path)
    expect(routes).toContainEqual({ path: aboutPage.path, form: false })
    expect(hasPage(aboutPage.path, routes)).toBe(true)
  })

  it('keeps every other route the same either way', () => {
    const published = build(aboutPage.path)
    expect(published.filter((route) => route.path !== aboutPage.path)).toEqual(build())
  })

  it('is the page the footer links to', () => {
    expect(footerNav.find((link) => link.id === 'about')?.path).toBe(aboutPage.path)
  })
})

describe('form page boundary', () => {
  // Made-up routes, so this holds whatever the real list contains.
  const routes = [
    { path: '/', form: false },
    { path: '/about', form: false },
    { path: '/write-to-us', form: true },
    { path: '/apply-here', form: true },
  ]

  it('needs a new document going onto or off a form page', () => {
    expect(crossesFormBoundary('/write-to-us', '/', routes)).toBe(true)
    expect(crossesFormBoundary('/', '/write-to-us', routes)).toBe(true)
    expect(crossesFormBoundary('/write-to-us/', '/about', routes)).toBe(true)
  })

  it('keeps in-app navigation between pages of the same kind', () => {
    expect(crossesFormBoundary('/about', '/', routes)).toBe(false)
    expect(crossesFormBoundary('/apply-here', '/write-to-us', routes)).toBe(false)
    expect(crossesFormBoundary('/write-to-us?step=2', '/write-to-us', routes)).toBe(false)
  })
})

describe('stored forms (ADR-0011, #173)', () => {
  it('treats /f/<slug> as a form page, and nothing that only looks like one', () => {
    expect(isFormRoute(storedFormExample)).toBe(true)
    expect(isFormRoute(`${storedFormExample}/`)).toBe(true)
    expect(isFormRoute(`${storedFormExample}?lang=cy`)).toBe(true)
    for (const path of ['/f', '/f/', '/f/Sample', '/f/-sample', '/f/a/b', '/admin/f/sample-form'])
      expect(isFormRoute(path), path).toBe(false)
  })

  it('loads a new document going onto or off a stored form', () => {
    expect(crossesFormBoundary(storedFormExample, '/')).toBe(true)
    expect(crossesFormBoundary('/', storedFormExample)).toBe(true)
    expect(crossesFormBoundary(storedFormExample, '/say-hello')).toBe(false)
  })
})

describe('volunteer role pages (ADR-0020)', () => {
  it("treats any role's application as a form page, and its page as not one", () => {
    // Roles are opened in the admin, so a role the route list has never heard of still gets the
    // spam check's policy on its application, and the normal policy on its page.
    for (const slug of ['trustee', 'treasurer', 'a-new-role']) {
      expect(isFormRoute(`/roles/${slug}/apply`), slug).toBe(true)
      expect(isFormRoute(`/roles/${slug}`), slug).toBe(false)
      expect(ROLE_PAGE.test(`/roles/${slug}`), slug).toBe(true)
      expect(ROLE_APPLY_PAGE.test(`/roles/${slug}/apply`), slug).toBe(true)
    }
    for (const path of ['/roles/apply', '/roles/-x/apply', '/roles/A/apply', '/roles/a/b/apply'])
      expect(isFormRoute(path), path).toBe(false)
  })

  it('loads a new document going onto or off an application', () => {
    expect(crossesFormBoundary('/roles/a-new-role/apply', '/roles/a-new-role')).toBe(true)
    expect(crossesFormBoundary('/roles/a-new-role', '/roles/a-new-role/apply')).toBe(true)
  })
})
