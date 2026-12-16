/**
 * The rule for an app's redirect URIs (ADR-0016 "The provider"), shared so the
 * apps page can say what is wrong before saving. The server checks again on
 * every write; this copy only saves a round trip.
 *
 * An absolute https URL with a host, no user name or password, no fragment and
 * no `*` anywhere, written exactly as the URL parser would write it, so the
 * string registered is the only string that matches (RFC 9700 section 2.1).
 */
export const MAX_REDIRECT_URIS = 10
const MAX_REDIRECT_URI_LENGTH = 500

export function isAllowedRedirectUri(value: string): boolean {
  if (value.length > MAX_REDIRECT_URI_LENGTH || value.includes('*')) return false
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || !url.hostname) return false
  if (url.username || url.password || url.hash || value.includes('#')) return false
  return url.href === value
}
