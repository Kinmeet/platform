import { readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deployEnvironmentProblem } from './shared/deploy-env'
import { LIVE_SITE_URL, NEVER_INDEXED } from './shared/indexing'
import { siteLocales } from './shared/site-locales'
import { buildSecurityHeaders } from './server/utils/security-headers'

// Static files are served by Workers static assets without running the
// Worker, so they get their headers from a generated `_headers` file built
// from the same policy as the Worker's middleware.
function staticAssetHeaders(): string {
  const headers = buildSecurityHeaders({ path: '/' })
  const lines = Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`)
  // Nitro appends its own cache rules for /_nuxt/* after this block.
  return ['/*', ...lines, ''].join('\n')
}

export default defineNuxtConfig({
  compatibilityDate: '2026-10-20',
  devtools: { enabled: false },
  telemetry: false,

  modules: ['@nuxt/ui', '@nuxtjs/i18n', '@nuxt/eslint', '@nuxthub/core', '@nuxtjs/robots'],

  // Nuxt UI (ADR-0013). Our fonts are already bundled (ADR-0007), so its
  // fonts module stays off. Colour mode stays off: it adds an inline script
  // and the site has one theme.
  ui: {
    fonts: false,
    colorMode: false,
  },

  // Icons never come from another origin (firm rule 1, ADR-0013). Every icon
  // is bundled at build time from collections installed in node_modules
  // (@iconify-json/lucide). With provider 'none' there is no runtime fetch
  // at all, from the Iconify API, a CDN or our own icon endpoint. An icon
  // name built at runtime won't render: list it in clientBundle.icons.
  // Icons render as inline SVG: the CSS mode adds a <style> element from
  // script for an icon first drawn in the browser, which our policy refuses
  // without a nonce (P5, #173).
  icon: {
    provider: 'none',
    mode: 'svg',
    fallbackToApi: false,
    serverBundle: false,
    clientBundle: {
      scan: { globInclude: ['app/**/*.{vue,ts}', 'shared/**/*.ts'] },
    },
  },

  // NuxtHub for hub:db only (ADR-0009). Wrangler is the only tool that
  // applies migrations, everywhere: `bun run db:migrate:local` in development,
  // scripts/d1-migrate.sh on deploy. hub:kv, hub:blob and hub:cache stay off.
  hub: {
    db: {
      dialect: 'sqlite',
      // The local D1 that Wrangler migrates, never libSQL.
      driver: 'd1',
      migrationsDirs: [fileURLToPath(new URL('./migrations/db', import.meta.url))],
      applyMigrationsDuringDev: false,
      applyMigrationsDuringBuild: false,
    },
  },

  // D-14: search engines index live's public pages only. Live and every
  // Preview come from the same build (ADR-0009), so nothing here turns
  // indexing on: server/plugins/site-indexing.ts does, per request, when
  // KINMEET_ENV is `live`. Everywhere else every page sends
  // `X-Robots-Tag: noindex, nofollow` and a robots meta tag, and /robots.txt
  // disallows everything. Absolute and canonical URLs always name live.
  site: {
    url: LIVE_SITE_URL,
    indexable: false,
  },

  robots: {
    // On by default. Its client code can load a bot detection library and
    // keep results in localStorage, which we don't want near visitors.
    botDetection: false,
    // Keep /robots.txt to the rules alone.
    credits: false,
    // Never indexed, even on live: robots.txt disallows them, and their pages
    // send `X-Robots-Tag: noindex, nofollow`.
    disallow: [...NEVER_INDEXED],
  },

  routeRules: {
    // @nuxtjs/robots leaves /api out of its per-path header on an indexable
    // site, so the API says it here, on every environment.
    '/api/**': { headers: { 'X-Robots-Tag': 'noindex, nofollow' } },
  },

  css: ['~/assets/css/main.css'],

  features: {
    // Keep component CSS in files so the policy can stay style-src 'self'.
    inlineStyles: false,
  },

  runtimeConfig: {
    public: {
      // Set per environment by NUXT_PUBLIC_TURNSTILE_SITE_KEY in wrangler.jsonc
      // (#20). Empty means the spam check can't load and forms say so.
      turnstileSiteKey: '',
    },
  },

  typescript: {
    strict: true,
    typeCheck: false,
  },

  i18n: {
    defaultLocale: 'en-GB',
    strategy: 'no_prefix',
    // Never set a language cookie or redirect on the browser's language.
    detectBrowserLanguage: false,
    locales: [...siteLocales],
  },

  nitro: {
    preset: 'cloudflare_module',
    // Nitro treats every package as free of side effects unless it is listed here, so the
    // `Reflect` metadata polyfill the passkey library needs was dropped from the build and every
    // passkey route failed (server/plugins/reflect-metadata.ts). Added to Nitro's own defaults.
    moduleSideEffects: ['reflect-metadata/'],
    // Scheduled jobs (ADR-0002: server/tasks/). Each cron here must also be
    // listed under `triggers.crons` in wrangler.jsonc, which is kept by hand.
    experimental: { tasks: true },
    scheduledTasks: {
      // Daily at 03:17 UTC: delete personal data past its deletion date (P3, #31), and seal form
      // data left in clear or under an older key (ADR-0015, #224). Nitro starts a cron's tasks
      // together, not one after the other; each row write in the sealing job is compare-and-set,
      // so a row the deletion job removes meanwhile is simply missed.
      '17 3 * * *': ['retention:delete-expired', 'crypto:reseal-forms'],
    },
    cloudflare: {
      // NuxtHub turns deployConfig on: the build writes .output/server/wrangler.json
      // from the hand-kept wrangler.jsonc, flattening the CLOUDFLARE_ENV
      // environment into it (ADR-0009). Bindings are still written only in
      // wrangler.jsonc; scripts/check-generated-config.ts checks the result.
      nodeCompat: true,
    },
  },

  // The deployed entry refuses oversized bodies before Nitro (ADR-0008).
  // Production only: a custom entry breaks `nuxt dev`.
  $production: {
    nitro: {
      entry: fileURLToPath(new URL('./worker/entry.ts', import.meta.url)),
    },
  },

  hooks: {
    // Without CLOUDFLARE_ENV, Workers Builds would ship the local config, and
    // `--env` can't save it, so the build stops first (ADR-0009).
    'build:before': () => {
      const problem = deployEnvironmentProblem(process.env)
      if (problem) throw new Error(problem)
    },
    'nitro:build:public-assets': async (nitro) => {
      const publicDir = nitro.options.output.publicDir
      // Pages must be rendered by the Worker so they get a nonce and, on form
      // pages, Turnstile. A prerendered page would be served as a static file
      // with neither, so the build fails instead.
      const files = await readdir(publicDir, { recursive: true })
      const pages = files.filter((file) => file.endsWith('.html'))
      if (pages.length > 0) {
        throw new Error(`Prerendered pages are not allowed: ${pages.join(', ')}`)
      }
      // OFL condition 2: the font licences ship with the fonts (ADR-0007).
      const licences = ['fonts/Fredoka-OFL.txt', 'fonts/AtkinsonHyperlegibleNext-OFL.txt']
      const missing = licences.filter((licence) => !files.includes(licence))
      if (missing.length > 0) {
        throw new Error(`Font licences missing from the build: ${missing.join(', ')}`)
      }
      await writeFile(join(publicDir, '_headers'), staticAssetHeaders())
    },
  },

  eslint: {
    config: {
      stylistic: false,
    },
  },
})
