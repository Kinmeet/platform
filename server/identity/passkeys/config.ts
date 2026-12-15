/**
 * Which passkeys this environment accepts (ADR-0016, "Signing in").
 *
 * A passkey belongs to one RP ID. Live uses `kinmeet.org.uk` and accepts
 * assertions only from an exact list of live origins, never "any
 * subdomain". Staging and Previews use their own RP ID,
 * `preview.kinmeet.org.uk`, so a passkey made there never works on live.
 * Each Preview accepts only its own origin.
 *
 * These values are code, not Worker variables, so changing them is a
 * reviewed change.
 */

export interface PasskeyConfig {
  rpID: string
  rpName: string
  /** The exact origin the browser must report for this request. */
  origin: string
}

export const LIVE_RP_ID = 'kinmeet.org.uk'
export const PREVIEW_RP_ID = 'preview.kinmeet.org.uk'
/** Live origins that may use the live RP ID. Others join only by review. */
export const LIVE_ORIGINS: readonly string[] = ['https://kinmeet.org.uk']

const RP_NAME = 'Kinmeet'
/** `preview.kinmeet.org.uk` itself, or one label under it (`<branch>.preview…`). */
const PREVIEW_HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)?preview\.kinmeet\.org\.uk$/

function parse(url: string): URL | null {
  try {
    return new URL(url)
  } catch {
    return null
  }
}

/**
 * The settings for a request, or `null` when passkeys can't be used here, so
 * the caller refuses rather than guessing (fail closed).
 */
export function passkeyConfig(
  env: { KINMEET_ENV?: string },
  requestUrl: string,
): PasskeyConfig | null {
  const url = parse(requestUrl)
  if (!url || url.username || url.password) return null
  const origin = url.origin

  switch (env.KINMEET_ENV) {
    case 'live':
      return LIVE_ORIGINS.includes(origin) ? { rpID: LIVE_RP_ID, rpName: RP_NAME, origin } : null
    case 'staging':
    case 'preview':
      return url.protocol === 'https:' && url.port === '' && PREVIEW_HOST.test(url.hostname)
        ? { rpID: PREVIEW_RP_ID, rpName: RP_NAME, origin }
        : null
    case 'local':
      // Browsers allow WebAuthn on http only for localhost.
      return url.protocol === 'http:' && url.hostname === 'localhost'
        ? { rpID: 'localhost', rpName: RP_NAME, origin }
        : null
    default:
      return null
  }
}
