import { defineConfig, devices } from '@playwright/test'
import { LIVE_PERSIST_DIR, LIVE_PORT, LIVE_VARS } from './tests/e2e/live'
import { E2E_PERSIST_DIR } from './tests/e2e/local-d1'
import { SIGNED_IN_PERSIST_DIR, SIGNED_IN_PORT, SIGNED_IN_VARS } from './tests/e2e/signed-in'

// End-to-end tests run against the built Worker served by `wrangler dev`, so
// they see the same headers, policy and HTML as staging. Run `bun run build`
// first (the `test:e2e` script does this).
const port = Number(process.env.E2E_PORT ?? 8787)
const baseURL = `http://127.0.0.1:${port}`

// Specs that drive the Worker itself rather than a page run once, not per browser.
const workerSpecs = /(deletion-job|body-limits)\.spec\.ts/
// The signed-in admin scan runs against its own Worker, with made-up sign-in settings (#192).
const signedInSpecs = /admin-signed-in\.spec\.ts/
// Public pages with scripts off (plan 17.2, "No JS fallback").
const noJavaScriptSpecs = /no-javascript\.spec\.ts/
// What search engines see on live runs against its own Worker, with KINMEET_ENV=live (D-14, #198).
const liveSpecs = /robots-live\.spec\.ts/
// The cookie note (#366) floats over the page's corner, so every other spec
// starts with it closed, as a returning visitor would see the site.
// cookie-note.spec.ts clears this to test the note itself.
const cookieNoteClosed = {
  cookies: [],
  origins: [
    { origin: baseURL, localStorage: [{ name: 'kinmeet-cookie-note-closed', value: 'yes' }] },
  ],
}

/** A fresh local D1 with every migration and the made-up forms, in its own folder. */
const freshDatabase = (dir: string, ...seeds: string[]) => [
  `rm -rf ${dir}`,
  `bunx wrangler d1 migrations apply DB --local --persist-to ${dir}`,
  ...seeds.flatMap((seed) => [
    `bun tests/e2e/${seed}.ts > ${dir}/${seed}.sql`,
    `bunx wrangler d1 execute DB --local --persist-to ${dir} --file ${dir}/${seed}.sql`,
  ]),
]

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    // A service worker's requests can bypass page.route. The site has none
    // yet; adding one on purpose needs an ADR and a deliberate test change.
    serviceWorkers: 'block',
    // Lets a machine with its own Chromium build skip the browser download.
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH }
      : {},
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], storageState: cookieNoteClosed },
      testIgnore: [workerSpecs, signedInSpecs, noJavaScriptSpecs, liveSpecs],
    },
    {
      name: 'mobile',
      use: { ...devices['Pixel 7'], storageState: cookieNoteClosed },
      testIgnore: [workerSpecs, signedInSpecs, noJavaScriptSpecs, liveSpecs],
    },
    {
      name: 'no-javascript',
      use: { ...devices['Desktop Chrome'], javaScriptEnabled: false },
      testMatch: noJavaScriptSpecs,
    },
    { name: 'worker', testMatch: workerSpecs },
    {
      name: 'signed-in',
      use: { ...devices['Desktop Chrome'], baseURL: `http://127.0.0.1:${SIGNED_IN_PORT}` },
      testMatch: signedInSpecs,
    },
    {
      name: 'live',
      use: { ...devices['Desktop Chrome'], baseURL: `http://127.0.0.1:${LIVE_PORT}` },
      testMatch: liveSpecs,
    },
  ],
  webServer: [
    // A fresh local D1 with every migration applied and the made-up forms, then the built Worker
    // with the scheduled handler exposed at /__scheduled for the deletion job test. Sign-in is not
    // set up here, so the admin pages refuse (access-routes.spec.ts).
    {
      command: [
        // Made-up open forms for stored-form.spec.ts (ADR-0011, #173).
        ...freshDatabase(E2E_PERSIST_DIR, 'seed-forms'),
        `bunx wrangler dev --ip 127.0.0.1 --port ${port} --test-scheduled --persist-to ${E2E_PERSIST_DIR}`,
      ].join(' && '),
      url: baseURL,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    // The same Worker with made-up sign-in settings and a seeded session, for the signed-in admin
    // scan (#192). Its own database, so the two never share state.
    {
      command: [
        ...freshDatabase(SIGNED_IN_PERSIST_DIR, 'seed-forms', 'seed-admin', 'seed-directory'),
        [
          `bunx wrangler dev --ip 127.0.0.1 --port ${SIGNED_IN_PORT}`,
          `--persist-to ${SIGNED_IN_PERSIST_DIR}`,
          ...Object.entries(SIGNED_IN_VARS).map(([name, value]) => `--var ${name}:${value}`),
        ].join(' '),
      ].join(' && '),
      url: `http://127.0.0.1:${SIGNED_IN_PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    // The same Worker as live would run it, for what search engines see there (D-14, #198).
    {
      command: [
        ...freshDatabase(LIVE_PERSIST_DIR, 'seed-forms'),
        [
          `bunx wrangler dev --ip 127.0.0.1 --port ${LIVE_PORT}`,
          `--persist-to ${LIVE_PERSIST_DIR}`,
          ...Object.entries(LIVE_VARS).map(([name, value]) => `--var ${name}:${value}`),
        ].join(' '),
      ].join(' && '),
      url: `http://127.0.0.1:${LIVE_PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
})
