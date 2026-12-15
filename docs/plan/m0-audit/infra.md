# M0 audit: infra slice (config, CI, deploy, hooks, e2e, docs)

Reviewer slice: `wrangler*.jsonc`, `nuxt.config.ts`, `package.json` and `bun.lock`, Vitest and Playwright config, lint and format config, `.github/workflows/*`, `scripts/`, `.claude/hooks/` (and tests), `tests/e2e/`, `tests/unit/{config,scripts,public,helpers,setup}`, and the docs (CLAUDE.md, README, NOTICE, handbook, ADRs, runbooks, `docs/*.md`). Repository at 40efd77. Nothing in Cloudflare or GitHub was called.

Commands run (all local and read-only): `node --test .claude/hooks/test/hooks.test.mjs` (48 of 48 pass, 12.6 s); `bunx vitest run --project unit tests/unit/config tests/unit/scripts tests/unit/public tests/unit/migrations` (61 of 61 pass, 8 s); `bunx prettier --check .` (clean); `bunx eslint` over scripts, e2e, config tests, configs and hooks (clean); the Bash hook fed sample commands on stdin (nothing executed).

## 1. Overall judgement

The infrastructure is better than "written quickly" suggests. CI is real and fails closed. Actions are pinned by SHA. The secret scan checks a pinned gitleaks checksum. The generated Wrangler config is checked against a snapshot. The no-third-party and axe tests are driven from one route list, and a unit test proves every page file is in that list. The hooks are thorough and tested. The weaknesses are of a different kind. **The configuration and docs still describe the half-finished move of #115 and the pre-ADR-0012 world.** The old `env.staging` Worker and the `kinmeet-preview` D1, KV and R2 are still bound. `workers.dev` is still on for live. Deploy docs still tell the founder to build Access apps for `/admin` on `platform.kinmeet.workers.dev`. Every doc still says "not licensed for reuse", although the founder decided on AGPL-3.0 (D-49). D-14 (indexing) is decided but not built. NuxtHub and Drizzle were adopted (ADR-0009) but **nothing uses them**: no `hub:db` or `drizzle-orm` import exists anywhere in `server/`, `shared/` or `app/`. So the project pays all of NuxtHub's costs (the generated-config hazard, the `CLOUDFLARE_ENV` build variable, extra hook rules, a snapshot check) for no benefit. Against plan 17.2, about half the "rules that are tests" exist. Missing are the fixture lint, the route-permission scanner and role matrix, the docs and seed copy check, JavaScript-off tests, any coverage measurement, and the performance budget. Post-deploy checking is limited to headers on `/` of live. One real hook bypass was found: `cat -b .dev.vars` passes the secret-file guard. That is a safety net, not the control, but the hole is easy to close.

## 2. Verdicts

| Module                                                                           | Verdict | Reason                                                                                                                                                                                            |
| -------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wrangler.jsonc`                                                                 | FIX     | Stale `env.staging` with `kinmeet-preview` D1, KV and R2; `workers_dev: true` on live; `secrets.required` misses the sign-in secrets                                                              |
| `wrangler.preview-migrations.jsonc`                                              | KEEP    | Correct and tested; nit: no `migrations_table`, although Wrangler's default is the same name                                                                                                      |
| `nuxt.config.ts`                                                                 | FIX     | D-14 not built: `site.indexable: false` everywhere, no per-path rules, no `site.url`                                                                                                              |
| `package.json`, `bun.lock`                                                       | FIX     | `@nuxthub/core`, `drizzle-orm` and `drizzle-kit` unused; `"license": "UNLICENSED"` contradicts D-49; duplicate versions; no automated security updates                                            |
| `vitest.config.ts`, `tests/unit/setup`                                           | KEEP    | Clean two-project set-up; migrations applied per file and fast. No coverage set-up (see INF-06)                                                                                                   |
| `playwright.config.ts`, `tests/e2e/*`                                            | FIX     | Good shape. The robots spec hard-codes "noindex everywhere"; stale comments; depends on the real Turnstile host in CI                                                                             |
| ESLint, Prettier, `tsconfig.json`, `.editorconfig`                               | KEEP    | Minimal and standard (`withNuxt(prettier)`)                                                                                                                                                       |
| `.github/workflows/ci.yml`                                                       | FIX     | Real, but only about half of plan 17.2                                                                                                                                                            |
| `.github/workflows/check-deployed.yml`, `scripts/check-deployed.sh`              | FIX     | Still checks the old Workers on workers.dev; checks only headers on `/`; cannot see zone script injection                                                                                         |
| `.github/workflows/review-verdict.yml`                                           | FIX     | Any dispatcher can approve as any persona; no CODEOWNERS on infrastructure paths                                                                                                                  |
| `.github/workflows/pr-description.yml`, `scripts/pr-body.ts`, `check-pr-body.ts` | KEEP    | Small, tested, injection-safe (body passed through the environment)                                                                                                                               |
| `.github/workflows/secret-scan.yml`                                              | KEEP    | Pinned version and checksum, full history plus the working tree                                                                                                                                   |
| `scripts/check-generated-config.ts` and its snapshot                             | KEEP    | Good guard. Its cost exists only because of NuxtHub (INF-04)                                                                                                                                      |
| `scripts/check-build-output.ts`                                                  | KEEP    | Narrow and useful                                                                                                                                                                                 |
| `scripts/check-copy.ts`                                                          | FIX     | Checks locale files only; plan 17.2 also wants Markdown docs and seed text                                                                                                                        |
| `scripts/check-cloudflare-features.ts`                                           | FIX     | Never run by anything; needs a token that CI doesn't have                                                                                                                                         |
| `scripts/d1-migrate.sh`, `shared/deploy-env.ts`                                  | FIX     | Still carry the `staging` path for the retired Worker                                                                                                                                             |
| `.claude/hooks/*` and their tests                                                | FIX     | Thorough and tested, but a `-b`/`-t` flag bypasses the secret-file guard; prune the `kinmeet-preview` and staging allowances after retirement                                                     |
| `tests/unit/config/*`                                                            | KEEP    | Useful drift guards, though several only restate the config (exact `toEqual` on routes, a grep of `vitest.config.ts` text)                                                                        |
| `tests/unit/helpers/jsonc.ts`                                                    | FIX     | Hand-rolled parser: loops for ever on an unterminated `/*`, and strips `,}` inside strings                                                                                                        |
| `tests/unit/helpers/forms-v2.ts`, `tests/unit/scripts`, `tests/unit/public`      | KEEP    | Fine                                                                                                                                                                                              |
| `CLAUDE.md`                                                                      | FIX     | Says "not licensed for reuse"; "`workers.dev` still works"; Access-policy wording                                                                                                                 |
| `README.md`, `NOTICE.md`                                                         | FIX     | Contradict D-49 (AGPL-3.0); no `LICENSE` file                                                                                                                                                     |
| `docs/handbook.md`                                                               | FIX     | "NOT open source", "admin page behind Cloudflare Access", sprint plan from October                                                                                                                |
| `docs/deploys.md`                                                                | REWRITE | A finished migration checklist for #115 posing as the deploy doc. Its Access-for-`/admin` steps are obsolete since ADR-0012. No release, Time Travel or rollback procedure that matches plan 16.2 |
| `docs/environments.md`                                                           | FIX     | Old rows and ids, a link to a removed "one-time setup" step, and robots text to update for D-14                                                                                                   |
| `docs/adr/README.md` and ADR statuses                                            | FIX     | Index says 0010 is Accepted although it is superseded; 0012 to 0014 still Proposed after release                                                                                                  |
| `docs/runbooks/*`                                                                | FIX     | Release, rollback and migrations runbooks still "Planned" after the first live release; `add-admin` still names Access                                                                            |
| `.claude/rules/cloudflare.md`, `privacy.md`, `terminology-and-copy.md`           | FIX     | Describe a separate staging Worker with Access policies; cite ADR-0010 for purposes and stored text (now ADR-0011)                                                                                |
| `docs/admin.md`, `docs/database.md`, `docs/personas.md`                          | KEEP    | Current with ADR-0011 and ADR-0012; the persona model is still the agreed one (plan review item 8)                                                                                                |

Totals: 10 KEEP, 19 FIX, 1 REWRITE. Findings: 0 critical, 0 high, 9 medium (INF-01 to INF-09), 6 low (INF-10 to INF-15).

## 3. Findings (most severe first)

### INF-01: Old Worker resources are still bound, `workers.dev` is still on for live, and the pieces that keep them alive are spread across the repository

- **Severity:** medium (a go-live condition). **Confidence:** high.
- **Where:**
  - `wrangler.jsonc:67-155`: `env.staging`, with `previews` on D1 `kinmeet-preview` 74454f75…, KV 87dfe82d… and R2 `kinmeet-preview`.
  - `wrangler.jsonc:168`: `"workers_dev": true` on `env.live`.
  - `.github/workflows/check-deployed.yml:33-39`.
  - `shared/deploy-env.ts:5`: `['live', 'staging']`.
  - `scripts/d1-migrate.sh:12-13,33`.
  - `tests/unit/config/sign-in.test.ts:21-24` and `nuxthub.test.ts:58` (`>= 4` DB entries).
  - `.claude/hooks/lib/safeguarding.mjs`: `allowedDatabases` reads every DB entry in `wrangler.jsonc`.
- **What is wrong:** Plans 16 and 19.1 and the 15 December review all say to retire `kinmeet-preview` and the old `platform-staging` and `platform-live` Workers, and to switch `workers.dev` off. The plan review makes both new go-live conditions. With `workers_dev: true`, production is also served at `platform.kinmeet.workers.dev`. That is a second public host for live. Forms refuse there, because `SITE_ORIGIN` doesn't match, but the host exists. Once indexing is on (INF-02), it becomes a duplicate site that search engines can index. Because `allowedDatabases` reads `wrangler.jsonc`, the hooks still accept remote D1 commands against `kinmeet-preview`. While `deploy-env.ts` allows `staging`, a Workers Build with `CLOUDFLARE_ENV=staging` still ships.
- **Fix:** Once the founder has done step 6 of `docs/deploys.md`, one PR should:
  - delete `env.staging`;
  - set `workers_dev: false` on `env.live` (and check whether `preview_urls` can also go now that Previews are served on `*.preview.kinmeet.org.uk`; this needs checking against Cloudflare's docs);
  - drop `staging` from `DEPLOY_ENVIRONMENTS` and `d1-migrate.sh`;
  - drop the two old matrix rows from `check-deployed.yml`;
  - update the config tests and the generated-config snapshot.

  The hooks follow automatically.

### INF-02: D-14 (indexing) is decided but not built, and the one switch in place can't express it

- **Severity:** medium. **Confidence:** high on the gap, medium on the mechanism.
- **Where:** `nuxt.config.ts:65-80`; `tests/e2e/robots.spec.ts:4-31`; `docs/environments.md:170`.
- **What is wrong:** The founder decided D-14 on 15 December: index the public pages, but never `/f/*` result pages, `/admin` or `/helper`. Today `site.indexable: false` sends `noindex, nofollow` on every page, and `robots.txt` says `Disallow: /`. The comment and docs say "turning it on is this one setting". That is not true, for three reasons:
  1. Production and every Preview come from **the same build** (`CLOUDFLARE_ENV=live` for both, ADR-0009). So a build-time `site.indexable: true` would index Previews and staging too. Indexability has to be decided at run time from `KINMEET_ENV`, through an environment-specific var such as `NUXT_SITE_INDEXABLE` in `vars`, or a `robots:config` hook. Check that the site-config runtime override works under `cloudflare_module`.
  2. No per-path rules exist. `/f/**`, `/admin/**`, `/api/**` and `/sign-in` need `Disallow` lines or route rules with `robots: false`. Some pages set a `noindex` meta tag themselves (`app/pages/admin/*.vue`, `sign-in.vue`, `FormsPage.vue:65`), but the plan wants this centrally and tested.
  3. `site.url` is not set, so canonical and sitemap URLs have no origin. `/helper` doesn't exist in this app (it probably belongs to Kinmeet mail), so the rule is a forward guard.

  `robots.spec.ts` asserts "noindex everywhere", so it has to become environment-aware. Run e2e with `KINMEET_ENV=live` for one project, or unit-test the rule function.

- **Fix:** One PR. Pick the indexable flag at run time from `KINMEET_ENV`, with live only. Add disallow and route rules for `/f/**`, `/admin/**`, `/api/**` and `/sign-in`. Set `site.url`. Make the e2e tests cover both a Preview and live, and add `X-Robots-Tag` to `check-deployed.sh`. This depends on INF-01, because `workers.dev` would otherwise be indexable too.

### INF-03: The Bash hook's secret-file guard is bypassed by `-b` or `-t` before a quoted path

- **Severity:** medium. **Confidence:** high (reproduced).
- **Where:** `.claude/hooks/guard-bash.mjs:42-46` and `264-273`.
- **What is wrong:** `withoutMessages` strips the quoted value after `-m`, `--message`, `--body`, `--title`, `-b` or `-t` **in any command**, not only in `git` and `gh` commands. It runs before the secret-file token check. Fed to the hook on stdin, `cat .dev.vars` exits 2 (blocked), but `cat -b '.dev.vars'` and `cat -t ".env"` exit 0 (allowed). Many tools take `-b` or `-t` (`cat`, `sort`, `head -c`…). The permission `deny` rules cover only the Read tool. The hooks are documented as a safety net, but this is the only guard against reading `.dev.vars` through Bash, and it is a one-character slip away.
- **Fix:** Strip message flags only within segments that match `git … commit`, `gh pr` or `gh issue`, as `withoutProse` already does, and run the secret-file check over `withoutProse(fullCommand)`. Add test cases for `cat -b '.dev.vars'`, `sort -t ',' .env` and a real `git commit -m ".env mentioned"`.

### INF-04: NuxtHub and Drizzle are adopted but unused, so the project carries their full cost for nothing

- **Severity:** medium. **Confidence:** high.
- **Where:**
  - `package.json:31,34,51`: `@nuxthub/core`, `drizzle-orm`, `drizzle-kit`.
  - `nuxt.config.ts:51-63,119-126,136-142`.
  - `scripts/check-generated-config.ts` and `scripts/generated-config.live.json`.
  - `.claude/hooks/guard-bash.mjs:146-167,305-323`.
  - `docs/adr/0009-adopt-nuxthub.md` ("Phase 2: Drizzle schema … New database code uses `hub:db`").
- **What is wrong:** A search for `drizzle` or `hub:db` in `server/`, `shared/` and `app/` returns nothing. Every query is raw `env.DB.prepare(...)`. Phase 2 (`server/db/schema.ts`) never happened, yet plan 03's stack table says "Drizzle ORM (typed queries)". NuxtHub's only effect is to switch on Nitro `deployConfig`. That causes the `--env`-is-ignored hazard, the build-time `CLOUDFLARE_ENV` requirement, the hook rule that a hand deploy after a live build counts as live, the snapshot check and a page of deploy docs. `drizzle-kit` also pulls `esbuild` 0.18.20 into `bun.lock`, a dev-only copy of an old release.
- **Fix:** The founder decides one of two things.
  - **(a)** Do phase 2 now, so the cost buys something. This fits the planned P4 and plan 22 rework of the data layer, which will touch every query anyway.
  - **(b)** Record in a new ADR that NuxtHub is dropped. Remove the three packages and the `hub` config, set `deployConfig` off, and retire the generated-config machinery and the matching hook rules.

  Either is fine. The current half-state is not.

### INF-05: The licence docs contradict the founder's AGPL-3.0 decision (D-49)

- **Severity:** medium (legal clarity, and it blocks mail chunks 2 to 5). **Confidence:** high.
- **Where:** `NOTICE.md:1-11`; `README.md:9`; `CLAUDE.md:31`; `docs/handbook.md:32`; `package.json:4` (`"license": "UNLICENSED"`). There is no `LICENSE` file.
- **What is wrong:** D-49, decided 15 December, makes the platform AGPL-3.0, because ported mail code is most likely a derivative of an AGPL app. Every repository statement still says "not open source, no licence granted". Plan 03 line 85 ("no AGPL or GPL code in our tree") contradicts D-49 too; that is a plan fix, flagged here.
- **Fix:** One PR, with the founder's go-ahead:
  - add `LICENSE` (the AGPL-3.0 text);
  - set `"license": "AGPL-3.0-only"` (or `-or-later`, as the founder chooses);
  - rewrite `NOTICE.md` (copyright line, the intended transfer to the CIO, attribution for the mail-fork code and third-party notices);
  - update README, CLAUDE.md and the handbook;
  - check that the font OFL notices still sit alongside.

### INF-06: CI covers only about half of plan 17.2's "rules that are tests", and the quality gates in 17.4 don't exist

- **Severity:** medium. **Confidence:** high.
- **Where:** `.github/workflows/ci.yml`; `vitest.config.ts` (no `coverage`); `scripts/check-copy.ts:1-25`.
- **What exists:**
  - no-third-party and CSP on every public route, the stored form, the 404 page, refused admin pages and signed-in admin pages;
  - axe WCAG 2.2 AA on the same set;
  - security headers (e2e, unit and post-deploy);
  - per-table retention tests;
  - the copy check, but on locale files only;
  - the secret scan, the generated-config snapshot and the botd check.
- **What is missing, compared with 17.2 and 17.4:**
  - **Fixture lint** (emails at `@example.test`, names from a fake list): absent, and fixtures use `example.com` and `example.org`.
  - **Route scanner plus role matrix** (`requirePermission` in every `/api/admin` handler): absent. `server/middleware/10.admin-sign-in.ts` guards the prefix centrally, which reduces the risk. The matrix becomes essential once P4 roles arrive.
  - **Copy check over Markdown docs and seed text:** absent. Seed text is checked only when a form is published, not when a migration inserts it.
  - **Retention registry and migration scan** ("every personal-data table has `delete_after`"): only per-table tests, so a new table without a test passes CI.
  - **"How we handle data" snapshot from `purposes.ts`:** the page is unpublished, so not yet due.
  - **JavaScript-off e2e for read pages and form posts:** absent (no `javaScriptEnabled: false` anywhere).
  - **Keyboard path per form:** only `site-shell` and the admin specs press keys.
  - **Coverage:** none collected, so the 90% targets on `server/safeguarding`, `shared/forms` and `server/tasks/retention` can't be checked.
  - **Performance budget** (100 KB JS, LCP): absent.
  - **Smoke tests on staging** after deploy: absent (see INF-08).
  - e2e runs against local `wrangler dev`, not a Preview. That is a sound choice, given Access, but plan 16.2 says otherwise.
- **Fix:** Separate small PRs, in this order:
  1. a retention registry test (list every table from `sqlite_master`, and require a `delete_after` column or an explicit exemption list);
  2. a route-permission scanner over `server/api/admin/**`;
  3. Vitest coverage with thresholds on the named folders;
  4. a JavaScript-off e2e project for the public read pages;
  5. the copy check extended to `docs/**/*.md` and `shared/forms/seeds/*`;
  6. the fixture lint.

  Update plan 16.2 and 17.1 to say e2e runs on the built Worker locally.

### INF-07: The deploy and release docs describe a finished migration, not how the system works today

- **Severity:** medium (operational; plan 18 continuity). **Confidence:** high.
- **Where:**
  - `docs/deploys.md:5,37-94`: "Moving to one Worker". Step 3 has Access apps for `/admin`, `/api/admin` and `/safeguarding` on `platform.kinmeet.workers.dev`; step 5 checks `https://platform.kinmeet.workers.dev`.
  - `docs/deploys.md:13`: "On the Free plan…"; the account is on Workers Paid.
  - `docs/deploys.md:33-35`: rollback.
  - `docs/environments.md:110-111,122,125,128`.
  - `docs/runbooks/README.md:16-24`.
  - `.claude/rules/cloudflare.md:4`.
- **What is wrong:**
  - Sign-in moved to OIDC (ADR-0012), so the Access-app steps for production paths are obsolete. Followed today, they would put Access in front of `/admin` on workers.dev and confuse the model.
  - The rollback section says "revert the merge on `live`" or roll back in the dashboard. It omits plan 16.2's rules: record a D1 Time Travel bookmark before every live migration, and never roll a database change back, only fix forward. A code rollback after an expand-and-contract migration can break.
  - `environments.md:128` points to "step 1 of the one-time setup in deploys.md", which no longer exists.
  - The `deploy.md`, `rollback.md` and `migrations.md` runbooks are still "Planned", although live has been released.
  - `cloudflare.md` still says each environment has "its own Worker … and Access policies".
- **Fix:** Rewrite `deploys.md` as the current state: the three environments, the build and deploy commands, the release steps including the Time Travel bookmark, rollback with forward-only migrations, and Preview clean-up. Move the #115 checklist into the issue. Update `environments.md` and `cloudflare.md`. Write `rollback.md` and `release.md`, or fold them into `deploys.md`, and mark them done in the runbook index.

### INF-08: Post-deploy checking is thin and blind to Cloudflare zone script injection

- **Severity:** medium. **Confidence:** high.
- **Where:** `scripts/check-deployed.sh:10-45`; `scripts/check-cloudflare-features.ts` (no workflow runs it); `.github/workflows/check-deployed.yml`.
- **What is wrong:** Firm rule 1 can be broken by settings on the **zone**, not the code: Rocket Loader, email obfuscation, Web Analytics auto-injection and Zaraz. The e2e suite runs on local `wrangler dev`, so it can never see them. `check-cloudflare-features.ts` would catch them, but it needs an API token, and no workflow runs it. `check-deployed.sh` fetches only `/` and checks only headers. The script itself is fine as a header check. So a dashboard toggle on `kinmeet.org.uk` could add a third-party or inline script to live, and nothing would notice. Separately, there is no smoke test on staging, which plan 16.2 wants. Previews sit behind Access, so a runner needs an Access service token for that.
- **Fix:** Extend `check-deployed.sh`, which needs no credentials:
  - fetch the HTML of `/`, `/say-hello` and one role page;
  - fail on any `<script src>` that isn't same-origin (except Turnstile on form pages), on any `/cdn-cgi/` script (such as `email-decode.min.js`, `rocket-loader` or `beacon.min.js`), and on any `<script>` without our nonce;
  - check `X-Robots-Tag` per D-14.

  Optionally run `check-cloudflare-features.ts` weekly from a scheduled workflow with a read-only token, if the founder accepts one more GitHub secret.

### INF-09: The reviewer-bot workflow lets anyone who can dispatch it approve as any persona, and nothing requires the founder on infrastructure paths

- **Severity:** medium (governance). **Confidence:** high.
- **Where:** `.github/workflows/review-verdict.yml:10-77`; there is no `.github/CODEOWNERS`.
- **What is wrong:** Agents work through the founder's GitHub account, and the workflow posts APPROVE as the bot with a free-text `reviewer` input. An agent that authored a PR can therefore record its own approval, under any persona name, and satisfy branch protection. The plan accepts the persona-review model (review item 8), so this is not a defect in the model. But it means approval is an attestation, not a control. That matters most for the files that decide what reaches live or what agents may do: `wrangler.jsonc`, `.github/workflows/**`, `.claude/hooks/**`, `.claude/settings.json`, `scripts/d1-migrate.sh`, `scripts/check-*.ts` and `shared/deploy-env.ts`. The safeguarding rule depends on "only reviewed code reaching `live`". Here the founder's merge of `main` into `live` is the real control, which is fine, but the docs should say so.
- **Fix:**
  - Add `CODEOWNERS`, with the founder's own review required on the paths above (enforced through the branch protection setting).
  - Restrict the workflow's `reviewer` input to a `choice` list of persona names.
  - Say plainly in `docs/runbooks/pr-reviews.md` that the founder's `live` merge is the control.

### INF-10: Live's `secrets.required` misses the sign-in secrets, and Previews require none

- **Severity:** low. **Confidence:** high.
- **Where:** `wrangler.jsonc:202-204`; `wrangler.jsonc:233-277`.
- **What is wrong:** Live sets `OIDC_CLIENT_ID`, but `AUTH_SECRET` and `OIDC_CLIENT_SECRET` aren't in `secrets.required`. A deploy with either missing succeeds, and the admin then answers 503 for everyone. This fails closed, but nothing warns. Plan 16.3 wants a start-up check for required secrets.
- **Fix:** Add both to `env.live.secrets.required`, and update the snapshot. Check whether `previews` supports `secrets.required` against base-config secrets.

### INF-11: Worker bindings are typed by hand, contrary to the Cloudflare rule

- **Severity:** low. **Confidence:** high.
- **Where:**
  - `package.json:24`: `cf-typegen` exists, but no `worker-configuration.d.ts` is committed.
  - Per-file `interface …Env` with optional fields, for example `server/safeguarding/store.ts:137`.
  - `bun.lock` holds `@cloudflare/workers-types` 4.20260702.1, 5.20261208.1 and 5.20261214.1.
- **What is wrong:** `.claude/rules/cloudflare.md` says to run `wrangler types` and commit the result. Hand-written env types drift from `wrangler.jsonc`: a renamed binding compiles, then fails at run time.
- **Fix:** Generate `worker-configuration.d.ts` with `wrangler types`. Add a CI step that regenerates it and fails on a diff. Retire the ad-hoc env interfaces when their areas are next touched.

### INF-12: Stale references in ADRs, rules and comments

- **Severity:** low. **Confidence:** high.
- **Where:**
  - `docs/adr/README.md:31-36`: 0010 is listed as "Accepted", but its file says its forms part is superseded; 0012, 0013 and 0014 are "Proposed" although released; 0004 is still "Proposed".
  - `.claude/rules/privacy.md:6` and `terminology-and-copy.md:16`: purposes and stored admin text are credited to ADR-0010; they live under ADR-0011 now.
  - `docs/handbook.md:62,84-88`: "admin page behind Cloudflare Access"; sprint plan from October.
  - `docs/runbooks/README.md:21`: `add-admin` "for … Cloudflare Access".
  - `tests/e2e/no-third-party.spec.ts:134` and `tests/e2e/turnstile.ts:14-15`: refer to `apply.spec.ts`, which doesn't exist.
  - `CLAUDE.md:28`: "`workers.dev` still works for now".
- **Fix:** One docs-tidy PR. Fold the CLAUDE.md lines into INF-05's PR.

### INF-13: The e2e suite depends on the real Turnstile host and never makes a real submission

- **Severity:** low. **Confidence:** medium.
- **Where:** `tests/e2e/no-third-party.spec.ts:113-121`; `accessibility.spec.ts:178-184`; `stored-form.spec.ts:128-190`; `form-homes.spec.ts:29`.
- **What is wrong:** The tests that check form pages wait for the real widget from `challenges.cloudflare.com`. That is right for proving the policy allows it, but it makes CI depend on an outside service, and #148 already records hangs. Every form submission in e2e is mocked with `page.route('**/api/f/**')`. So no browser test drives a real POST through the built Worker (origin check, Turnstile rejection with the test secret, D1 write). Unit tests cover the handler, but not the built Worker's wiring.
- **Fix:** Add one e2e that submits a seeded form for real, with Cloudflare's always-pass test keys (already the local defaults), and checks the stored row through `wrangler d1 execute --local`. Leave the real-widget load test as it is, but give it a clear failure message that says "Turnstile unreachable".

### INF-14: The hand-rolled JSONC parser in the tests is fragile

- **Severity:** low. **Confidence:** high.
- **Where:** `tests/unit/helpers/jsonc.ts:20-26`.
- **What is wrong:** An unterminated `/*` makes `indexOf` return -1, so `i` resets to 0 and the loop never ends; CI would hang. The trailing-comma regex also edits text inside strings (for example a var value containing `,}`).
- **Fix:** Use Wrangler's own config reader (`unstable_readConfig` from `wrangler`, which is already a dependency) or the `jsonc-parser` package. This also tests the config exactly as Wrangler reads it.

### INF-15: Dependency upkeep

- **Severity:** low. **Confidence:** high.
- **Where:** `bun.lock`; there is no `.github/dependabot.yml`.
- **What is wrong:** Exact pinning is right (security rule), but nothing proposes security updates. The lockfile carries duplicates: `vite` 8.3.5 and 8.4.3, `zod` 4.6.6 and 4.6.7, `h3` 1 and 2, `esbuild` 0.18, 0.25 and 0.28.
- **Fix:** Turn on Dependabot security updates (GitHub's own service, no third party), grouped weekly. Run `bun update` once to dedupe within ranges.

## 4. Suggested GitHub issues

### REWRITE

- **Rewrite docs/deploys.md as the current deploy, release and rollback guide.** Replace the finished #115 checklist with how `platform` is built and deployed today, the release steps (including a D1 Time Travel bookmark before live migrations) and rollback with forward-only migrations. Drop the Access-for-`/admin` steps (ADR-0012). Mark the `deploy`, `rollback` and `migrations` runbooks as done in `docs/runbooks/README.md`.

### FIX

- **Retire env.staging, the kinmeet-preview bindings and workers.dev (after the founder's step 6).** Remove `env.staging` from `wrangler.jsonc` and set `workers_dev: false` on live. Drop `staging` from `shared/deploy-env.ts` and `scripts/d1-migrate.sh`, and the old Workers from `check-deployed.yml`. Update the config tests, the generated-config snapshot and `docs/environments.md`.
- **Build D-14: index live's public pages only.** Choose indexability at run time from `KINMEET_ENV` (Previews share live's build). Disallow `/f/**`, `/admin/**`, `/api/**` and `/sign-in`, and set `site.url`. Make `robots.spec.ts` cover both the Preview and live settings, and check `X-Robots-Tag` after deploy.
- **Close the `-b`/`-t` bypass in guard-bash's secret-file check.** Strip message flags only inside `git commit` and `gh pr`/`gh issue` segments. Add regression tests for `cat -b '.dev.vars'` and similar.
- **Decide NuxtHub: do Drizzle phase 2 or remove it.** Nothing imports `hub:db` or `drizzle-orm`. Either write `server/db/schema.ts` and use it, or drop `@nuxthub/core`, `drizzle-orm` and `drizzle-kit` with a superseding ADR, and retire `deployConfig`, the snapshot check and the matching hook rules.
- **Relicense the platform as AGPL-3.0 (D-49).** Add `LICENSE`, set `license` in `package.json`, and rewrite `NOTICE.md`, the README, CLAUDE.md and the handbook. Founder's go-ahead needed.
- **Add a retention registry test and an admin route-permission scanner (plan 17.2).** Fail when a table lacks `delete_after` without a listed exemption. Fail when a handler under `server/api/admin` doesn't go through the permission guard.
- **Collect coverage and enforce the plan 17.4 thresholds on the named folders.** Add Vitest coverage (v8 or istanbul, whichever works in the Workers pool), with 90% lines on `server/safeguarding`, `shared/forms` and `server/tasks/retention`.
- **Add JavaScript-off e2e for public read pages and form posts.** Add a Playwright project with `javaScriptEnabled: false` over `publicRoutes`, asserting content renders and the form either posts or says why it can't.
- **Widen check:copy to docs and seed text, and add the fixture lint.** Run the banned terms over `docs/**/*.md` and `shared/forms/seeds/*`. Fail on fixture emails outside the reserved test domains.
- **Make check-deployed catch zone script injection.** Fetch HTML from several live pages. Fail on cross-origin or `/cdn-cgi/` scripts and on scripts without our nonce. Optionally schedule `check-cloudflare-features.ts` weekly with a read-only token.
- **Add CODEOWNERS for infrastructure paths and restrict review-verdict's reviewer input.** Require the founder's review on `wrangler.jsonc`, workflows, hooks, `.claude/settings.json`, deploy scripts and `shared/deploy-env.ts`. Make `reviewer` a choice list.
- **Require AUTH_SECRET and OIDC_CLIENT_SECRET on live.** Add them to `env.live.secrets.required` and refresh the snapshot.
- **Generate Worker binding types with wrangler types.** Commit `worker-configuration.d.ts`, check it in CI, and move code to `Cloudflare.Env` when touched.
- **Tidy stale ADR statuses, rules and comments.** Fix the ADR index statuses, the ADR-0010 to ADR-0011 references in the rules, the handbook's Access and sprint text, the `apply.spec.ts` comments, and `add-admin` in the runbook index.
- **Add one real end-to-end form submission.** Submit a seeded form through the built Worker with the test Turnstile keys, and check the stored row in local D1.
- **Replace the test JSONC parser with Wrangler's config reader.** This removes the hang on an unterminated comment and tests the config exactly as Wrangler reads it.
- **Turn on Dependabot security updates and dedupe bun.lock.** Weekly grouped PRs. Run `bun update` once to remove duplicate `vite`, `zod` and `esbuild` versions.

### KEEP (no issue needed)

Secret scan, PR-description check, generated-config check, build-output check, the Vitest set-up, lint and format config, the font-licence test, and `docs/admin.md`, `database.md` and `personas.md`.
