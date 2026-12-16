import { privacyPage } from './pages/privacy'
import { accessibilityPage } from './pages/accessibility'
import { promisePage } from './pages/promise'
import { dataPage } from './pages/data'
import { aboutPage } from './pages/about'

/**
 * Every public route in the app, in one place.
 *
 * The no-third-party-requests test loads each of these, and the security
 * headers use `form` to decide whether Cloudflare Turnstile may load. Every
 * new page must be added here, or the route coverage test fails.
 */
export interface PublicRoute {
  path: string
  /** True only for pages that show a form protected by Turnstile (S5). */
  form: boolean
  /** The focused layout (the apply flow): no main nav and no footer. */
  focused?: boolean
  /**
   * The sign-in layout (#364): one framed panel with the wordmark as the way home, so no site
   * header (banner). Its footer keeps the source code link and the published statements.
   */
  signIn?: boolean
  /**
   * False when the spam check only appears on the form's last page, so the
   * page contacts Cloudflare only once it's needed (Callum, #81). Form pages
   * load it straight away otherwise. Any route that sets this must have a
   * spec that reaches its last page and asserts Turnstile loads there, as
   * `tests/e2e/form-homes.spec.ts` does, because the no-third-party test no
   * longer checks it on arrival (Nadia, #81).
   */
  spamCheckOnLoad?: boolean
}

/** A page that is built before it is published, as in `shared/pages/`. */
export interface DraftablePage {
  path: string
  published: boolean
}

/**
 * Every draftable page, in the order its route is listed. A new one needs its
 * file in `shared/pages/`, plus its import and one line here, and nothing
 * else in this file, so two draft-page PRs no longer conflict (#149). A unit
 * test checks that every page in `shared/pages/` is listed:
 * - the all-ages promise (#77), once its copy is agreed;
 * - the privacy notice (#144) and the accessibility statement (#145), once
 *   the founder's M1 review has agreed them;
 * - how we handle data (#302), generated from the purposes registry, which
 *   the founder publishes with the privacy notice.
 * - the About page (#304), once the founder's M1 review agrees its words.
 */
export const draftablePages: readonly DraftablePage[] = [
  promisePage,
  privacyPage,
  accessibilityPage,
  dataPage,
  aboutPage,
]

/** What decides which pages are public. Tests pass their own to try a flag. */
export interface PublishedContent {
  /** Open volunteer roles; see `exampleOpenRoles`. */
  roles: readonly { slug: string }[]
  pages: readonly DraftablePage[]
}

/**
 * Volunteer roles live in D1 and are opened in the admin (ADR-0020), so which role pages exist is
 * not known here. Their pages are matched by pattern (`ROLE_PAGE`, `ROLE_APPLY_PAGE`), as stored
 * forms are. The trustee role, which migration 0029 seeds as open with its stored form, stands
 * for them in the route list, so the no-third-party, accessibility and header tests load a role
 * page and an application.
 */
export const exampleOpenRoles: readonly { slug: string }[] = [{ slug: 'trustee' }]

export function buildPublicRoutes(content: PublishedContent): PublicRoute[] {
  return [
    { path: '/', form: false },
    // The open roles list (#301).
    { path: '/roles', form: false },
    // One page per open role (#13); `exampleOpenRoles` stands for them all.
    ...content.roles.map((role) => ({ path: `/roles/${role.slug}`, form: false })),
    // Where a sign-in that did not work lands (#174). Not indexed.
    { path: '/sign-in', form: false, signIn: true },
    // Setting up a passkey from an enrolment link, and the passkey re-check (#232). Not indexed.
    { path: '/passkey/enrol', form: false, signIn: true },
    { path: '/passkey/confirm', form: false, signIn: true },
    // A sign-in to a registered app that can't go ahead (#233). Not indexed.
    { path: '/oauth/blocked', form: false, signIn: true },
    // Where an email sign-in link lands (#232); it uses the link only when the button is pressed. Not indexed.
    { path: '/sign-in-link', form: false, signIn: true },
    // Say hello (#14): the spam check loads with the page (S5).
    { path: '/say-hello', form: true },
    // Each draftable page, once it's published.
    ...content.pages
      .filter((page) => page.published)
      .map((page) => ({ path: page.path, form: false })),
    // Each role's application (#15), drawn from its stored form: every page of it is one
    // address, so the policy allows the spam check throughout, but it only loads on the last.
    ...content.roles.map((role) => ({
      path: `/roles/${role.slug}/apply`,
      form: true,
      focused: true,
      spamCheckOnLoad: false,
    })),
  ]
}

export const publicRoutes: readonly PublicRoute[] = buildPublicRoutes({
  roles: exampleOpenRoles,
  pages: draftablePages,
})

/**
 * Pages that are built but not published yet. Each answers 404 until its
 * flag is turned on, which moves it into `publicRoutes`. The end-to-end tests
 * check each one is a 404 to a visitor. A signed-in admin can read them, marked
 * as drafts (`server/middleware/20.draft-preview.ts`). The founder says when a
 * page is ready, and any change can then turn its flag on (16 December 2026).
 */
export const draftRoutes: readonly string[] = draftablePages
  .filter((page) => !page.published)
  .map((page) => page.path)

/** Whether a request path is one of `draftRoutes`, with or without a trailing slash or query. */
export function isDraftPath(path: string): boolean {
  const clean = (path.split('?')[0] ?? '').replace(/\/+$/, '') || '/'
  return draftRoutes.includes(clean)
}

/**
 * Pages that need a signed-in person (P4, #174), such as the admin pages.
 * They are never public, so they can't be loaded like the routes above.
 * Instead, the end-to-end tests check that each one refuses a visitor who is
 * not signed in, with the P5 headers and no third-party requests. A page here
 * must not also be in `publicRoutes`.
 */
export const accessRoutes: readonly string[] = [
  '/admin',
  // Say hello messages and applications (#321): where admins reach the forms now.
  '/admin/hello',
  '/admin/applications',
  '/admin/forms',
  '/admin/forms/reviews',
  '/admin/forms/00000000-0000-4000-8000-0000000f0001',
  '/admin/forms/00000000-0000-4000-8000-0000000f0001/responses',
  // Setting up a platform passkey from a Kinmeet mail session (#232), until the switch-over.
  '/admin/passkey',
  '/admin/safeguarding',
  // People and groups (#230). The person is made up and not seeded, so its page says so; the
  // group is seeded by tests/e2e/seed-admin.ts.
  '/admin/people',
  '/admin/people/new',
  '/admin/people/00000000-0000-4000-8000-0000000f0401',
  '/admin/groups',
  '/admin/groups/00000000-0000-4000-8000-0000000f0301',
  // Registered apps for the platform's sign-in provider (#233).
  '/admin/apps',
  // The volunteer directory and its org chart (#234).
  '/admin/directory',
  '/admin/directory/org-chart',
  // Volunteer roles (ADR-0020). The trustee role's id comes from migration 0029.
  '/admin/roles',
  '/admin/roles/00000000-0000-4000-8000-0000000a0001',
]

/**
 * A form built in the forms builder (ADR-0011, #173), at `/f/<slug>`. Which forms exist is in
 * D1, not here, so these pages are matched by pattern: each is a form page, so the spam check may
 * load, and a slug that is not an open form answers 404. The end-to-end tests seed one made-up
 * form at `storedFormExample` and load it like the routes above (stored-form.spec.ts).
 */
export const STORED_FORM_PAGE = /^\/f\/[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/
export const storedFormExample = '/f/sample-form'

/**
 * A volunteer role's page and its application (ADR-0020). Which roles are open is in D1, so these
 * are matched by pattern. Every application is a form page, so the spam check may load there; a
 * role that isn't open answers 404 at both.
 */
export const ROLE_PAGE = /^\/roles\/[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])$/
export const ROLE_APPLY_PAGE = /^\/roles\/[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])\/apply$/

/**
 * Stored forms with an address of their own (ADR-0011 phase 4): `/f/<slug>` for one of these
 * redirects there, so each form is at one address. The slug and id come from migration 0011. A
 * volunteer role's application moves to `/roles/<slug>/apply` too; the page asks the server which
 * slugs are open roles (ADR-0020).
 */
export const formHomes: Readonly<Record<string, string>> = {
  hello: '/say-hello',
}

export function isFormRoute(path: string, routes: readonly PublicRoute[] = publicRoutes): boolean {
  const clean = path.split('?')[0]?.replace(/\/+$/, '') || '/'
  return (
    STORED_FORM_PAGE.test(clean) ||
    ROLE_APPLY_PAGE.test(clean) ||
    routes.some((route) => route.form && route.path === clean)
  )
}

/**
 * True when moving between these paths goes onto or off a form page. The
 * security policy is set once per document from the first path loaded, so
 * such a move must load a new document to get the right policy (#20, P5).
 */
export function crossesFormBoundary(
  to: string,
  from: string,
  routes: readonly PublicRoute[] = publicRoutes,
): boolean {
  return isFormRoute(to, routes) !== isFormRoute(from, routes)
}

/**
 * The largest request body, in bytes, each route accepts. Enforced in front
 * of Nitro (server/entry/body-limit.ts), so a bigger body is refused with 413
 * before anything reads it (issue #54). Routes with an id in the path are in
 * `bodyLimitPatterns`; a route that reads its body still checks its own cap.
 */
export const bodyLimits: Readonly<Record<string, number>> = {
  // Passkey sign-in and the re-check carry a signed assertion (#232): ASSERTION_BODY_CAP.
  '/api/auth/passkey/sign-in/finish': 8 * 1024,
  '/api/auth/passkey/step-up/finish': 8 * 1024,
  // Enrolling carries the new public key and its attestation: REGISTRATION_BODY_CAP.
  '/api/auth/passkey/enrol/finish': 16 * 1024,
  '/api/auth/passkey/switch-over/finish': 16 * 1024,
  // The provider's form bodies (#233): OAUTH_FORM_CAP in server/utils/oauth/http.ts.
  '/oauth/token': 4 * 1024,
  '/oauth/revoke': 4 * 1024,
  // Registering an app: up to ten redirect URLs and its allow-lists.
  '/api/admin/apps': 16 * 1024,
}

/** Routes with an id in the path, which `bodyLimits` can't name one by one. */
export const bodyLimitPatterns: readonly { method: string; pattern: RegExp; limit: number }[] = [
  // A response to an ADR-0011 form (#173): RESPONSE_BODY_CAP in server/forms/submit.ts.
  { method: 'POST', pattern: /^\/api\/f\/[a-z0-9-]{1,32}$/, limit: 160 * 1024 },
  // Saving an ADR-0011 draft: the definition's stored limit is 256 KB of JSON characters.
  {
    method: 'PUT',
    pattern: /^\/api\/admin\/f\/[0-9a-f-]{36}\/draft$/,
    limit: 3 * 256 * 1024 + 8 * 1024,
  },
  // Moving a response carries a reason of up to 2,000 characters.
  {
    method: 'POST',
    pattern: /^\/api\/admin\/f\/[0-9a-f-]{36}\/responses\/[0-9a-f-]{36}\/move$/,
    limit: 8 * 1024,
  },
  // A review carries a comment of up to 2,000 characters and up to 4 KB of scores.
  {
    method: 'PUT',
    pattern: /^\/api\/admin\/f\/[0-9a-f-]{36}\/responses\/[0-9a-f-]{36}\/review$/,
    limit: 16 * 1024,
  },
  // A say hello reply: 10,000 characters, as JSON with room for escapes (#396).
  {
    method: 'POST',
    pattern: /^\/api\/admin\/f\/[0-9a-f-]{36}\/responses\/[0-9a-f-]{36}\/reply$/,
    limit: 64 * 1024,
  },
  // Creating a form sends its settings.
  { method: 'POST', pattern: /^\/api\/admin\/f$/, limit: 8 * 1024 },
  // Saving a volunteer role's words: the stored limit is 128 KB of JSON characters (ADR-0020).
  {
    method: 'PUT',
    pattern: /^\/api\/admin\/roles\/[0-9a-f-]{36}$/,
    limit: 3 * 128 * 1024 + 8 * 1024,
  },
]

/** Any other route: no body on GET and HEAD, and only a small one otherwise. */
export const DEFAULT_BODY_LIMIT = 1024

export function bodyLimitFor(
  method: string,
  path: string,
  limits: Readonly<Record<string, number>> = bodyLimits,
): number {
  const clean = path.split('?')[0]?.replace(/\/+$/, '') || '/'
  const limit = limits[clean]
  if (limit !== undefined) return limit
  const matched = bodyLimitPatterns.find(
    (entry) => entry.method === method.toUpperCase() && entry.pattern.test(clean),
  )
  if (matched) return matched.limit
  return method === 'GET' || method === 'HEAD' ? 0 : DEFAULT_BODY_LIMIT
}
