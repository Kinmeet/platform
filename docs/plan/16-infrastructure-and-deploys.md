# 16 Infrastructure and deploys

[Back to the index](00-index.md)

_Update, 15 December 2026. Some of this section is now out of date, so this note comes first:_

- _Live is at `https://kinmeet.org.uk` (first release PR #189, admin at `/admin`). Previews run at `<branch>.preview.kinmeet.org.uk`; `preview.kinmeet.org.uk` redirects to `main` (staging). Previews sit behind an Access app (ADR-0014). The `workers.dev` URLs in 16.1 are being retired._
- _Zones on the account: `kinmeet.org.uk`, `kinmeet.uk`, `kinmeet.org` (`kinmeet.co.uk` wasn't bought). The account is on **Workers Paid** (D-03 done). Most of the domain cutover in 16.6 is done._
- _Releases: the founder merges `main` into `live` with a merge commit, never a squash._
- _Second system until it's moved in: `kinmeet-mail` Worker (Kinmeet/mailflare, branch `nuxt`) with D1 `mailflare` and `mailflare-preview`, R2 `mailflare-raw` and `mailflare-preview` (EU), four KV namespaces and seven queues. Its data needs the same retention and backup cover as the platform's until chunk 6 ([08.5](08-mail-platform.md#85-migration-chunks))._
- _Still to do: retire the old `platform-live` and `platform-staging` Workers (#115) and switch off `workers.dev` for `platform`._

Only Cloudflare account `0fa695ccf43f64b3eb9fae94520109b4` (Kinmeet) is used. All storage uses jurisdiction `eu`.

## 16.1 Environments

|            | Local            | Preview (any branch)                                | Staging (Preview of `main`)         | Live                                                 |
| ---------- | ---------------- | --------------------------------------------------- | ----------------------------------- | ---------------------------------------------------- |
| URL        | `localhost:3000` | `<branch>-platform.kinmeet.workers.dev`             | `main-platform.kinmeet.workers.dev` | `platform.kinmeet.workers.dev`, then the real domain |
| Access     | none             | Access, team only                                   | Access, team only                   | Public site open; admin behind Access                |
| Data       | Seed data        | Shared Preview D1 (`kinmeet-staging`), made-up data | Same                                | Real (`kinmeet-live`)                                |
| Mail       | log              | log                                                 | log                                 | Real, once the domain exists                         |
| Migrations | local            | not run (shared DB)                                 | run by the `main` build             | run by the `live` build                              |
| Turnstile  | test keys        | test keys                                           | test keys                           | live widget                                          |

`kinmeet-preview` D1 and R2 are retired in M0.

## 16.2 Pipeline

```mermaid
flowchart LR
  PR[Pull request] --> CI[GitHub Actions CI: lint, typecheck, unit, Worker tests, build, e2e on Preview, axe, no-third-party, copy checks, migration tests]
  PR --> PV[Workers Builds Preview of the branch]
  CI --> RV[Review, security label when needed]
  RV --> MAIN[Merge to main]
  MAIN --> STG[Workers Builds: migrate staging D1, upload Preview of main = staging]
  STG --> SMK[Smoke tests on staging]
  SMK --> REL[Release PR main to live, founder approves]
  REL --> LIVE[Workers Builds on live: CLOUDFLARE_ENV=live, migrate live D1, deploy]
  LIVE --> PSM[Post-deploy smoke, rollback if red]
```

- Build commands per branch are set in Workers Builds; `live` is protected (founder approval, linear history).
- Migrations run before the new code takes traffic and must be backward compatible with the previous release (expand, then contract in a later release).
- Rollback: `wrangler rollback` to the previous version (code only); database changes are never rolled back, only fixed forward. Before every live migration, a D1 Time Travel bookmark is recorded in the release notes.

## 16.3 Configuration

`wrangler.jsonc` holds bindings per environment (`env.live`), all resource ids (non-secret). Secrets set by `wrangler secret put` or the dashboard, listed in [14.6](14-security.md#146-secrets-and-keys). A start-up check refuses requests if a required binding or secret is missing (DP8), returning a code page.

## 16.4 Resources inventory

| Resource               | Staging and Previews                                | Live                                 |
| ---------------------- | --------------------------------------------------- | ------------------------------------ |
| D1 `DB`                | `kinmeet-staging`                                   | `kinmeet-live`                       |
| D1 `SG_DB`, `VAULT_DB` | created at M2c                                      | created at M2c                       |
| KV `KV`                | staging namespace                                   | live namespace                       |
| KV `RECEIPTS`          | (retire; fold into `KV` with prefix)                | live namespace                       |
| R2 `R2`                | `kinmeet-staging`                                   | `kinmeet-live`                       |
| R2 `BACKUPS`           | none                                                | `kinmeet-live-backups` (M2c)         |
| Queues                 | `kinmeet-staging-jobs`, `-email-events`             | `kinmeet-live-jobs`, `-email-events` |
| Rate limiters          | namespaces 140x                                     | namespaces 130x                      |
| Turnstile              | test widget                                         | live widget                          |
| Access                 | App over `*.preview` and `preview` (Kinmeet admins) | None: sign-in is in the app          |

## 16.5 Plan and cost

| Item                                                                                    | Cost                            | When                   |
| --------------------------------------------------------------------------------------- | ------------------------------- | ---------------------- |
| Workers Paid (includes Email Sending 3,000/month, longer D1 Time Travel, higher limits) | about $5 a month                | M1, before mail (D-03) |
| Domain(s)                                                                               | about £10 to £40 a year         | D-04                   |
| Zero Trust Free                                                                         | £0 up to 50 users               | now                    |
| Outside security review                                                                 | quote needed (D-31)             | before M2c             |
| Bank feed provider                                                                      | varies, many free for charities | M3                     |

## 16.6 Domain cutover

When the domain exists: add the zone, Workers custom domain for the site, Email Routing and Sending set-up, DNS records (SPF, DKIM, DMARC, MTA-STS later), `SITE_ORIGIN` change, Access apps moved to the domain, HSTS. `workers.dev` route then redirects to the domain.
