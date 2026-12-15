# 03 Architecture

[Back to the index](00-index.md)

_Update, 15 December 2026: the stack adds Nuxt UI with bundled Lucide icons (ADR-0013). Sign-in is OIDC through Kinmeet mail, so `ACCESS_*` variables give way to `OIDC_*` and `AUTH_SECRET` (ADR-0012). Forms routes are `/f/<slug>`, `/api/f`, `/api/admin/f` and `/api/auth/callback`. The site runs on `kinmeet.org.uk`, with Previews at `<branch>.preview.kinmeet.org.uk` (ADR-0014). A second system, Kinmeet mail (`kinmeet-mail` Worker at `mail.kinmeet.org.uk`), sits beside the platform until it's moved in ([08](08-mail-platform.md)). The `SG_DB` and `VAULT_DB` split is kept as an engineering choice for blast radius, though encryption by default ([22](22-encryption-by-default.md)) makes it less important._

## 3.1 System context

```mermaid
flowchart TB
  subgraph People
    P[Public visitors, parents and carers, applicants]
    V[Volunteers in group roles]
    C[Central team and trustees]
    L[Safeguarding lead and deputy]
  end
  subgraph Cloudflare["Cloudflare, Kinmeet account (EU jurisdiction)"]
    A[Cloudflare Access, admin and safeguarding paths]
    W["platform Worker: Nuxt app (fetch, scheduled, email, queue handlers)"]
    D1[(D1: kinmeet-live)]
    SGD[(D1: kinmeet-live-safeguarding, M2c)]
    VD[(D1: kinmeet-live-vault, M2c)]
    KV[(KV: short-lived tokens)]
    R2[(R2: files and attachments)]
    R2B[(R2: encrypted backups)]
    Q[[Queues: jobs, email events]]
    ES[Email Service: routing in, sending out]
    T[Turnstile]
  end
  Bot[Kinmeet Discord bot, the founder's Rust bot, hosted separately]
  Bank[FCA-authorised open banking aggregator, M3]
  Mail[Other mail servers]

  P -->|HTTPS, same origin only| W
  P -.->|form pages only| T
  V -->|passkey sign-in| W
  C --> A --> W
  L --> A
  W --- D1 & SGD & VD & KV & R2 & R2B & Q
  Mail -->|MX| ES -->|email handler| W
  W -->|send_email binding| ES --> Mail
  Bot <-->|signed HTTPS, /api/bot/v1 and events| W
  W -->|server to server, M3| Bank
```

People only ever talk to the `platform` Worker on our own origin. The Worker alone reads and writes storage and talks to outside services. Turnstile is the only third-party request a browser makes, and only on form pages.

## 3.2 The single Worker and its handlers

One Worker, `platform`, built by Workers Builds (founder, 27 Oct). Its entry (`worker/entry.ts`, ADR-0008) wraps Nitro's Cloudflare module and exports four handlers.

| Handler     | Triggered by                        | Does                                                                                | Section                   |
| ----------- | ----------------------------------- | ----------------------------------------------------------------------------------- | ------------------------- |
| `fetch`     | Every HTTP request                  | Body-size guard, then Nitro: security headers, Access check, session, routes, pages | 3.4                       |
| `scheduled` | Cron Triggers (production only)     | Retention deletion, outbox sweep, backups, reminders, key-holder checks             | 3.6                       |
| `email`     | Email Routing, once a domain exists | Inbound mail into mailboxes or the safeguarding store                               | [08](08-mail-platform.md) |
| `queue`     | Queues                              | Outbound mail, bot events, delivery events, heavy jobs                              | 3.6                       |

P2 (draft) suggested separate small Workers for scheduled jobs. This plan keeps **one Worker** because the founder chose one Worker with Previews, cron runs in its own invocation with its own CPU budget, and queue consumers isolate slow work from requests. If a job ever threatens the site's limits, it moves to a Workflow in the same Worker before a second Worker is considered.

## 3.3 Technology stack

Versions are the pins on `main` as of 29 Oct 2026. M0 re-checks each against the current release, and the "wait a week for any new release" rule (ADR-0009 condition) applies to every upgrade.

| Layer                            | Choice                                                                                                       | Pin                                     | Why                                                                                                |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Package manager and scripts      | Bun                                                                                                          | 1.4.4                                   | Founder, 25 Oct. Nuxt build, Vitest and Wrangler still run on Node 24 through `bun run` (ADR-0003) |
| Framework                        | Nuxt 4 (Vue 3, Nitro `cloudflare_module` preset)                                                             | nuxt 4.6.2, vue 3.5.44                  | S1                                                                                                 |
| Cloudflare integration           | NuxtHub `@nuxthub/core`                                                                                      | 0.10.11 exact                           | Founder, 27 Oct (ADR-0009): D1 via Drizzle, KV, Blob (R2) helpers; `hub:cache` stays off           |
| Database access                  | Drizzle ORM (typed queries); SQL migrations reviewed by hand                                                 | drizzle-orm 0.45.4, drizzle-kit 0.31.11 | ADR-0009; `drizzle-kit push`, `migrate` and `drop` are refused by hooks                            |
| Validation                       | Zod 4, `jitless`                                                                                             | 4.6.5                                   | ADR-0005; no `new Function` under our CSP                                                          |
| i18n                             | `@nuxtjs/i18n`                                                                                               | 10.6.0                                  | DP7                                                                                                |
| Robots                           | `@nuxtjs/robots`                                                                                             | 7.0.2                                   | noindex until D-14                                                                                 |
| Fonts                            | Fredoka and Atkinson Hyperlegible Next, self-hosted from `@fontsource`                                       | 5.3.0                                   | Firm rule 1 (ADR-0007)                                                                             |
| Passkeys (M2a)                   | `@simplewebauthn/server` and `@simplewebauthn/browser`                                                       | current major, pinned at M2a            | Web Crypto based, runs on Workers; widely reviewed                                                 |
| Mail parsing (M1 phase D)        | `postal-mime`                                                                                                | pinned at phase D                       | MIT; the parser Cloudflare documents                                                               |
| HTML sanitising for inbound mail | A Workers-compatible allow-list sanitiser, chosen at phase D by ADR                                          | pinned at phase D                       | Defence in depth beside the sandboxed iframe                                                       |
| Browser crypto (M2c)             | Web Crypto (AES-256-GCM, X25519, HKDF, PBKDF2) plus one audited library for Argon2id, served from our origin | chosen by ADR at M2c (D-19)             | P5                                                                                                 |
| Unit and integration tests       | Vitest 5 with `@cloudflare/vitest-plugin`                                                                    | 5.0.5, 1.4.7                            | Runs in the Workers runtime                                                                        |
| End-to-end tests                 | Playwright with `@axe-core/playwright`                                                                       | 1.64.1, 4.14.0                          | Accessibility, no-third-party and journey tests                                                    |
| Lint and format                  | ESLint 10 (`@nuxt/eslint`), Prettier 3                                                                       | as pinned                               |                                                                                                    |
| Types                            | TypeScript 6.0.3, `vue-tsc`                                                                                  |                                         | TS 7 not yet supported by `vue-tsc`                                                                |
| CLI                              | Wrangler                                                                                                     | 4.152.0                                 | Builds and Previews                                                                                |

New dependencies need an ADR line naming the module or package considered, the licence (compatible with the platform's AGPL-3.0 licence, D-49), the maintainer status and why it is needed (DP6, handbook "existing module first" rule).

## 3.4 Request pipeline

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant AC as Cloudflare Access
  participant E as Worker entry (ADR-0008)
  participant N as Nitro middleware
  participant R as Route handler
  participant S as Storage (D1, KV, R2)

  B->>AC: request to /admin/* or /safeguarding/* only
  AC-->>B: sign-in if no Access session
  B->>E: HTTPS request
  E->>E: refuse body over the route's cap (413) before parsing
  E->>N: hand over to Nitro
  N->>N: 00 security headers, per-request CSP nonce
  N->>N: 10 Access JWT check (admin and safeguarding paths), fail closed
  N->>N: 20 app session (M2a), load person, roles and scopes
  N->>N: 30 origin check on every state-changing request
  N->>R: route
  R->>R: permission check (P4), input validation (Zod)
  R->>S: bound SQL only, in a batch where atomic
  R->>S: audit entry first for any sensitive read or change
  R-->>B: JSON or HTML, Cache-Control no-store for anything personal
```

Rules every route follows:

- **Same origin only.** No CORS. State-changing requests check `Origin` against `SITE_ORIGIN` and `Sec-Fetch-Site`.
- **Methods.** `GET` never changes state. Email links land on a page with a button that `POST`s.
- **Errors.** One JSON shape: `{ ok: false, error: "<code>" }` or `{ ok: false, errors: [{ field, code }] }`. No sentences from the API; the page maps codes to translated text. Logs carry a code and ids only.
- **Caching.** Public static assets are immutable and fingerprinted. Public pages cache briefly at the edge only when they hold nothing personal. Every admin, portal and API response is `no-store`.
- **Body caps.** One fixed cap per route prefix lives in `shared/routes.ts` and the entry; a route never raises it.

## 3.5 Route map

| Prefix                                                                                                                                              | Who                                                   | Protection                                                                 | Notes                                        |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------- |
| `/`, `/roles/*`, `/f/*`, `/groups/*`, `/meets/*`, `/pages/*`, `/policies/*`, `/privacy`, `/accessibility`, `/all-ages-promise`, `/report-a-concern` | Public                                                | None; Turnstile on form routes                                             | [06](06-public-website.md)                   |
| `/api/f/<slug>`                                                                                                                                     | Public                                                | Turnstile, rate limits, body cap, idempotency                              | [07](07-forms-engine.md)                     |
| `/api/concerns`                                                                                                                                     | Public                                                | Turnstile, rate limits; ciphertext only                                    | [09](09-safeguarding.md), M2c                |
| `/api/lists/*` (confirm, unsubscribe)                                                                                                               | Public                                                | Hashed single-use tokens                                                   | [08](08-mail-platform.md)                    |
| `/groups/<slug>/calendar.ics`, `/meets.ics`                                                                                                         | Public                                                | Read-only, cached                                                          | [10](10-groups-meets-volunteers-training.md) |
| `/api/auth/*` (callback now; own sign-in later)                                                                                                     | People with accounts                                  | OIDC through Kinmeet mail now; passkeys and email links after mail chunk 2 | [05](05-identity-and-access.md)              |
| `/portal/*`, `/api/portal/*`                                                                                                                        | Signed-in volunteers                                  | App session, role and group scope                                          | M2a onwards                                  |
| `/admin/*`, `/api/admin/*`                                                                                                                          | Central team and trustees                             | App session plus P4 checks (`requirePermission`)                           | Access only in front of Previews             |
| Publishing and other sensitive actions                                                                                                              | People with the permission                            | Fresh passkey check within 5 minutes (ADR-0012)                            | [05](05-identity-and-access.md)              |
| `/safeguarding/*`, `/api/safeguarding/*`                                                                                                            | Lead, deputy (and recovery holders for recovery only) | `safeguarding.read` plus fresh passkey plus sealed-tier key in the browser | [09](09-safeguarding.md)                     |
| `/vault/*`, `/api/vault/*`                                                                                                                          | Account holders                                       | App session plus vault unlock in the browser                               | [12](12-password-vault.md), M2c              |
| `/api/bot/v1/*`                                                                                                                                     | The bot                                               | HMAC signature, bot key scope only                                         | [13](13-discord-bot-api.md)                  |
| `/__scheduled`                                                                                                                                      | Local and CI only                                     | Not routed in deployed environments                                        | Tests                                        |

## 3.6 Background work

```mermaid
flowchart LR
  subgraph Request
    R1[Route] -->|same D1 batch| OB[(outbox table)]
  end
  subgraph Cron
    C1[03:17 retention deletion]
    C2[every 5 min outbox sweep]
    C3[02:10 encrypted backup]
    C4[06:00 reminders: DBS, training renewals, key-holder checks]
    C5[1st of month: monthly checks report]
  end
  OB --> C2 --> Q1[[queue: jobs]]
  R1 -.->|optional fast path| Q1
  Q1 --> H[queue handler]
  H --> ES[send_email]
  H --> BOT[POST to bot URL, signed]
  ESQ[[queue: email-events, from Email Service]] --> H2[queue handler: suppression and log]
```

- **Outbox pattern.** Anything that must happen after a change (a receipt email, a bot event, a campaign batch) is written to `outbox` in the **same D1 batch** as the change. A request may also enqueue it straight away; the 5-minute sweep catches anything missed. Consumers are idempotent by outbox id.
- **Queues.** `kinmeet-<env>-jobs` (our own work) and `kinmeet-<env>-email-events` (Email Service delivery events; no producer binding in our Worker, so our code cannot inject events). Messages hold ids, never personal data where avoidable; email addresses are read from D1 by the consumer.
- **Cron runs on production only** ([Previews limitations](https://developers.cloudflare.com/workers/previews/resources/#limitations)). CI runs every job end to end through `/__scheduled` locally.
- **Fallback.** The jobs use Nitro scheduled tasks (experimental). If an upgrade breaks them, the entry's own `scheduled` handler calls the same functions.

## 3.7 Repository layout

The existing layout (ADR-0002) is kept, with these folders added as features arrive.

```text
app/                       Nuxt app
  pages/                   public pages, /portal, /admin, /safeguarding, /vault
  components/              shared UI; components/forms/ is the form renderer
  composables/
  layouts/                 site, focused (apply flow), portal, admin
  utils/
server/
  api/                     route handlers, grouped by prefix
  middleware/              00 headers, 10 access, 20 session, 30 origin
  plugins/                 CSP nonce
  tasks/                   retention, outbox, backup, reminders
  queue/                   queue consumers
  email/                   inbound handler, transports, templates
  safeguarding/            the only code that touches safeguarding tables
  vault/                   vault API (ciphertext only)
  utils/                   db, auth, permissions, audit, retention, crypto helpers
shared/                    types and pure helpers used by app and server
  forms/                   definition schema, field library, runtime schema, publish checks
  pages/                   page definition schema
  privacy/                 purposes.ts (P3), roles.ts (P4 roles), permissions.ts
  copy/                    banned terms, British English list
  routes.ts                route list, body caps, CSP form routes
worker/                    entry: body limit, then Nitro; email, queue and scheduled exports
migrations/db/             SQL migrations for DB
migrations/safeguarding/   SQL migrations for SG_DB (M2c)
migrations/vault/          SQL migrations for VAULT_DB (M2c)
i18n/locales/              en-GB.json now, cy.json later
public/                    static files (fonts are bundled from packages)
scripts/                   CI checks: copy, generated config, build output, PR body, Cloudflare features
tests/unit/ tests/e2e/     Vitest and Playwright
docs/                      handbook, ADRs, API docs, runbooks, research, this plan's adopted form
.claude/                   rules, hooks, skills for agent contributors
```

## 3.8 Module boundaries

Code is arranged so the most sensitive parts are the smallest and easiest to review.

| Module                        | May touch                                                       | Must never touch                                                       |
| ----------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `server/safeguarding/`        | Safeguarding tables, `SAFEGUARDING_KEY` (until sunset), `SG_DB` | Anything else's secrets; logs with content                             |
| `server/vault/`               | `VAULT_DB` (ciphertext only)                                    | Any decryption                                                         |
| `server/utils/audit.ts`       | `audit_log` (insert only)                                       | Updates or deletes                                                     |
| `server/utils/permissions.ts` | Role assignments                                                | Storage of anything else                                               |
| Everything else               | `DB`, `KV`, `R2` through typed helpers                          | Safeguarding and vault tables or bindings (a unit test checks imports) |

## 3.9 Bindings and configuration

| Binding                                                                                  | Type                                           | Live resource                              | Preview (and staging) resource     | Milestone                                   |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------ | ---------------------------------- | ------------------------------------------- |
| `DB`                                                                                     | D1                                             | `kinmeet-live`                             | `kinmeet-staging`                  | M0                                          |
| `SG_DB`                                                                                  | D1                                             | `kinmeet-live-safeguarding`                | `kinmeet-staging-safeguarding`     | M2c                                         |
| `VAULT_DB`                                                                               | D1                                             | `kinmeet-live-vault`                       | `kinmeet-staging-vault`            | M2c                                         |
| `KV`                                                                                     | KV                                             | `kinmeet-live`                             | `kinmeet-staging`                  | M0                                          |
| `RECEIPTS`                                                                               | KV                                             | `kinmeet-live-receipts`                    | `kinmeet-staging-receipts`         | M1 (may fold into `KV` with a prefix at M0) |
| `R2`                                                                                     | R2                                             | `kinmeet-live`                             | `kinmeet-staging`                  | M1                                          |
| `BACKUPS`                                                                                | R2                                             | `kinmeet-live-backups` (lifecycle 90 days) | none                               | M2c                                         |
| `FORM_RATE_LIMITER`, `FORM_GLOBAL_RATE_LIMITER`, `AUTH_RATE_LIMITER`, `BOT_RATE_LIMITER` | Rate limiting                                  | namespace 13xx                             | namespace 14xx                     | M0 to M2a                                   |
| `JOBS`                                                                                   | Queue producer                                 | `kinmeet-live-jobs`                        | `kinmeet-staging-jobs`             | M1                                          |
| `EMAIL`                                                                                  | `send_email`, restricted to our role addresses | live domain                                | staging uses the capture transport | M1 phase D                                  |
| `ASSETS`                                                                                 | Static assets                                  | built output                               | built output                       | M0                                          |

Variables (not secrets): `KINMEET_ENV`, `SITE_ORIGIN`, `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_ADDRESS_DOMAIN` (secrets `OIDC_CLIENT_SECRET`, `AUTH_SECRET`, `DATA_KEY_V1`, `BIDX_KEY`), `NUXT_PUBLIC_TURNSTILE_SITE_KEY`, `EMAIL_TRANSPORT` (`capture` or `email_service`), `BOT_EVENTS_URL`, `APPLY_ROUND_CLOSES_AT` (until rounds are stored data, see [07](07-forms-engine.md)).

Secrets are listed in [14-security.md](14-security.md#146-secrets-and-keys).

## 3.10 Why D1 is split at M2c

The interim store sits in the main database (founder, 26 Oct). From M2c, safeguarding records and the vault each get their own D1 database, as P2 (draft) proposed, because:

- their Time Travel, backups and restores can be handled on their own schedule, and restoring the main database can never resurrect a safeguarding item;
- tooling and hooks can refuse a whole database by name, which is simpler and safer than refusing tables;
- the data is browser-encrypted ciphertext, so no join with the main database is ever needed.

Cost is nil on either plan (Free allows 10 databases, Paid 50,000+). This is an engineering choice recorded by ADR at M2c, not a founder decision, unless the founder wants it reopened.
