// Which environment search engines may index, and what they never may (D-14).
// Live and every Preview run the same build (ADR-0009), so this is decided at
// run time from KINMEET_ENV, never at build time.

/** Live's address: the origin of canonical and absolute URLs everywhere. */
export const LIVE_SITE_URL = 'https://kinmeet.org.uk'

/**
 * Paths no environment lets search engines index: form result pages, the
 * admin, the helper (a forward guard: it is not part of this app), the API
 * and sign-in, passkey set-up and the sign-in provider's endpoints included. robots.txt disallows them on live, and they send
 * `X-Robots-Tag: noindex` everywhere. Each is a robots.txt prefix, so `/admin`
 * also covers `/admin/forms`.
 */
export const NEVER_INDEXED = [
  '/f/',
  '/admin',
  '/helper',
  '/api',
  '/sign-in',
  '/passkey',
  '/oauth',
] as const

/**
 * Whether the site may be indexed. Only live is; staging, Previews, local runs
 * and a missing or misspelt KINMEET_ENV are not.
 */
export function siteIndexable(kinmeetEnv: string | undefined): boolean {
  return kinmeetEnv === 'live'
}
