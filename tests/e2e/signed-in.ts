/**
 * The made-up signed-in person for the admin scan (#192). Local end-to-end runs only: the
 * second `wrangler dev` in playwright.config.ts gets made-up sign-in settings, and
 * seed-admin.ts stores a session for this cookie value. Nothing here is a real account,
 * secret or address.
 */
export const SIGNED_IN_PORT = Number(process.env.E2E_SIGNED_IN_PORT ?? 8788)
export const SIGNED_IN_PERSIST_DIR = '.wrangler/e2e-signed-in-state'
/** The cookie value; the database holds only its SHA-256, as for a real session. */
export const SESSION_VALUE = 'e2e-made-up-session-value-for-local-runs-only'
/**
 * A second made-up session for the same person, which the sign-out test ends (#208), so the
 * other tests' session is never touched.
 */
export const SIGN_OUT_SESSION_VALUE = 'e2e-made-up-session-to-sign-out-for-local-runs-only'
/** A third, which the sign-out test with JavaScript off ends (#249). */
export const NO_JS_SIGN_OUT_SESSION_VALUE = 'e2e-made-up-session-to-sign-out-without-js-local-only'

/**
 * A fourth, for a made-up chair, who may manage apps (P4) where the secretary may not, so the
 * apps page can be scanned with its details open.
 */
export const APPS_SESSION_VALUE = 'e2e-made-up-chair-session-for-the-apps-page-local-only'

/** A made-up app registered with the platform's sign-in provider, for the apps page scan. */
export const SAMPLE_APP = '00000000-0000-4000-8000-0000000f0401'

/** A made-up data key (ADR-0015 form), for local end-to-end runs only. */
export const E2E_DATA_KEY = 'v1.e2eMadeUpDataKeyForLocalRunsOnly00000000000='

/**
 * Made-up sign-in settings, so the admin pages run as they do where sign-in is set up. The
 * provider is never asked: the seeded session is marked as checked, so it is not due a check.
 */
export const SIGNED_IN_VARS: Record<string, string> = {
  OIDC_ISSUER: 'https://mail.example.org',
  OIDC_CLIENT_ID: 'e2e-made-up-client',
  OIDC_CLIENT_SECRET: 'e2e-made-up-value',
  OIDC_ADDRESS_DOMAIN: 'example.org',
  AUTH_SECRET: 'e2e-made-up-value-for-local-runs-only-0000',
  // The site's own address, so actions (such as signing out) pass the same-origin check (#208).
  SITE_ORIGIN: `http://127.0.0.1:${SIGNED_IN_PORT}`,
  // Made-up standard-tier keys, so the identity tables can be read (#234). seed-directory.ts
  // seals its made-up people with the same data key.
  DATA_KEY: E2E_DATA_KEY,
  BLIND_INDEX_KEY: 'e2e-made-up-blind-index-key-for-local-runs-only',
  // A local run: mail is captured, never sent, so the say hello reply box can be used (#396).
  KINMEET_ENV: 'local',
}

/** A made-up draft form whose settings keep answers too long, so it has a problem to show. */
export const DRAFT_FORM = '00000000-0000-4000-8000-0000000f0005'

/** A made-up draft form with a date, a time and a date and time question, for the date fields (B27). */
export const DATES_FORM = '00000000-0000-4000-8000-0000000f0d01'

/** A made-up local group for the groups admin scan (#230). */
export const SAMPLE_GROUP = '00000000-0000-4000-8000-0000000f0301'
