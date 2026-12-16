import { publicRoutes, type PublicRoute } from './routes'

/**
 * Links in the site header and footer (#11). Wording lives in
 * `i18n/locales/` under `site.nav.<id>`.
 *
 * A link to a page that isn't built yet is left out until its route is
 * listed in `shared/routes.ts`, so the shell never shows a dead link (W10).
 */
export interface NavLink {
  id: string
  path: string
  /** A section on the page, without the `#`. */
  hash?: string
}

/**
 * Where the platform's source code is published. The platform is AGPL-3.0 (D-49), and section 13
 * asks that everyone using it over a network is offered its source, so the footer and the admin
 * bar link here (#260).
 */
export const SOURCE_CODE_URL = 'https://github.com/Kinmeet/platform'

/** Header links, in order. Say hello is shown as a button. */
export const mainNav: readonly NavLink[] = [
  { id: 'roles', path: '/roles' },
  { id: 'say_hello', path: '/say-hello' },
]

/**
 * The footer's main links, in order (the founder's footer redesign, option C): what a visitor
 * came to the site for. On a phone they are full-width rows.
 */
export const footerMainNav: readonly NavLink[] = [
  { id: 'roles', path: '/roles' },
  { id: 'say_hello', path: '/say-hello' },
  { id: 'about', path: '/about' },
  { id: 'promise', path: '/all-ages-promise' },
]

/** The footer's smaller links, in order: the notice and statements, under the main links. */
export const footerPolicyNav: readonly NavLink[] = [
  { id: 'privacy', path: '/privacy' },
  { id: 'data', path: '/how-we-handle-data' },
  { id: 'accessibility', path: '/accessibility' },
]

/** Every footer link, main links first. */
export const footerNav: readonly NavLink[] = [...footerMainNav, ...footerPolicyNav]

/** True once a page for this path is listed in `shared/routes.ts`. */
export function hasPage(path: string, routes: readonly PublicRoute[] = publicRoutes): boolean {
  return routes.some((route) => route.path === path)
}

/** The links whose pages exist. */
export function liveLinks(
  links: readonly NavLink[],
  routes: readonly PublicRoute[] = publicRoutes,
): NavLink[] {
  return links.filter((link) => hasPage(link.path, routes))
}

/** The `href` for a link. */
export function linkHref(link: NavLink): string {
  return link.hash ? `${link.path}#${link.hash}` : link.path
}
