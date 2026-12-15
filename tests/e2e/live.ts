/**
 * A local Worker that behaves as live does for search engines (D-14, #198): the same build,
 * with `KINMEET_ENV` set to `live`. Only robots-live.spec.ts runs against it. It has its own
 * made-up database, so it never shares state with the other Workers.
 */
export const LIVE_PORT = Number(process.env.E2E_LIVE_PORT ?? 8789)
export const LIVE_PERSIST_DIR = '.wrangler/e2e-live-state'
export const LIVE_VARS: Record<string, string> = { KINMEET_ENV: 'live' }
