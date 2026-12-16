import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineVitestProject } from '@nuxt/test-utils/config'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Two projects. Unit and integration tests run inside workerd, the same
// runtime as the deployed Worker; each test file gets a fresh local D1
// database with every migration in migrations/db applied
// (tests/unit/setup/apply-migrations.ts). Component tests mount Vue pages in
// a Nuxt environment (happy-dom) with mocked API endpoints. End-to-end browser
// tests live in tests/e2e (Playwright).
const dbMigrations = await readD1Migrations('migrations/db')

export default defineConfig({
  test: {
    // `bun run test:coverage`, which CI runs. Istanbul, because the Workers
    // pool can't collect V8 coverage. Plan 17.4 sets 90% of lines as a gate
    // on these modules; elsewhere coverage is a guide only.
    coverage: {
      provider: 'istanbul',
      include: ['app/**', 'server/**', 'shared/**', 'worker/**'],
      reporter: ['text-summary', 'json-summary'],
      thresholds: {
        'server/safeguarding/**': { lines: 90 },
        'shared/forms/**': { lines: 90 },
        'server/tasks/retention/**': { lines: 90 },
        'shared/auth/**': { lines: 90 },
        // The deletion job's helpers live outside server/tasks/retention.
        'server/utils/db/deletion.ts': { lines: 90 },
        'server/utils/retention.ts': { lines: 90 },
      },
    },
    projects: [
      {
        plugins: [
          cloudflareTest({
            miniflare: {
              compatibilityDate: '2026-10-20',
              compatibilityFlags: ['nodejs_compat', 'no_nodejs_compat_v2'],
              // STEP_DB starts empty, for tests that apply the migrations one at a time.
              d1Databases: ['DB', 'STEP_DB'],
              bindings: { TEST_DB_MIGRATIONS: dbMigrations },
            },
          }),
        ],
        // Nuxt's alias for shared/, so app/ helpers can be tested as they are written.
        resolve: { alias: { '#shared': fileURLToPath(new URL('./shared', import.meta.url)) } },
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts'],
          setupFiles: ['tests/unit/setup/apply-migrations.ts'],
          // Vitest blanks CSS imports by default; the contrast and page-width tests read our own
          // stylesheets.
          css: { include: [/app\/assets\/css\/[a-z-]+\.css/] },
        },
      },
      await defineVitestProject({
        test: {
          name: 'nuxt',
          include: ['tests/nuxt/**/*.test.ts'],
          environment: 'nuxt',
          environmentOptions: { nuxt: { domEnvironment: 'happy-dom' } },
        },
      }),
    ],
  },
})
