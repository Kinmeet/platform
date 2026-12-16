# Environments

Every resource is in the Kinmeet Cloudflare account (`0fa695ccf43f64b3eb9fae94520109b4`) and was created with **jurisdiction `eu`**, so its data is guaranteed to stay in the EU (P3). A location hint is only best effort and the jurisdiction can only be set when a resource is created, so a resource without it must be recreated, not changed.

Resource ids are not secrets. They live in [`wrangler.jsonc`](../wrangler.jsonc). How each environment is built and deployed is in [deploys.md](deploys.md) and [ADR-0001](adr/0001-deploys-with-workers-builds.md).

| Environment                 | Wrangler            | Worker                          | Built from                 | D1 (`DB`)         | KV (`KV`)         | R2 (`R2`)         | Data    |
| --------------------------- | ------------------- | ------------------------------- | -------------------------- | ----------------- | ----------------- | ----------------- | ------- |
| Local                       | top level           | `kinmeet-local`, never deployed | your machine               | simulated         | simulated         | simulated         | made-up |
| Previews, including staging | `env.live.previews` | Previews of `platform`          | every branch except `live` | `kinmeet-staging` | `kinmeet-staging` | `kinmeet-staging` | made-up |
| Live                        | `env.live`          | `platform` (production)         | `live` (the founder only)  | `kinmeet-live`    | `kinmeet-live`    | `kinmeet-live`    | real    |

The Preview of `main` is staging: https://preview.kinmeet.org.uk, which redirects to https://main.preview.kinmeet.org.uk ([ADR-0014](adr/0014-serve-on-kinmeet-org-uk.md)). Every Preview shares the `kinmeet-staging` resources, which have only ever held made-up data (on 27 October 2026 its `hello_messages`, `applications` and `email_log` tables were empty). The old `platform-staging` Worker (`env.staging`) and its Previews on `kinmeet-preview` are no longer in the config (#199). Deleting the old Workers and the `kinmeet-preview` resources in Cloudflare is the founder's ([deploys.md](deploys.md), step 6, #115).

`KINMEET_ENV` is set to `preview` or `live` so the app can tell where it is running.

## Ids

| Resource             | Id                                     |
| -------------------- | -------------------------------------- |
| D1 `kinmeet-staging` | `18c80f5f-3c72-4781-8d38-98ef6cc4a096` |
| D1 `kinmeet-live`    | `3b253758-831e-4db9-bb90-fb4598f215db` |
| KV `kinmeet-staging` | `5a9d7b8c548a4c3a8d596eec650a474b`     |
| KV `kinmeet-live`    | `90bba5907a604bc49aead31e93c939fc`     |

R2 buckets are named, not numbered: `kinmeet-staging` and `kinmeet-live`. The founder creates them in the dashboard with jurisdiction EU (step 1 of the one-time setup in [deploys.md](deploys.md)), because the team's API connection cannot set an R2 jurisdiction. Deploys fail until they exist.

## Other bindings

- `FORM_RATE_LIMITER` (5 per 60 seconds) and `FORM_GLOBAL_RATE_LIMITER` (100 per 60 seconds, to be tuned by Services). Counts are per Cloudflare location. Each environment has its own `namespace_id` (local 100x, live 130x, Previews of `platform` 140x; 110x and 120x belonged to the retired staging Worker), because limiters with the same id share counters across Workers.
- D1 migrations live in `migrations/db/`. Live is migrated by its deploy command, `scripts/d1-migrate.sh live`. The shared Preview database is migrated by `scripts/d1-migrate.sh preview` through `wrangler.preview-migrations.jsonc`, only in builds of `main` ([Previews, D1 migrations](https://developers.cloudflare.com/workers/previews/resources/#d1-migrations)).

## Secrets

Secrets are never in the repository. Each environment needs its own values, set by the founder (or another account admin) with Wrangler, never pasted into an issue, pull request or chat:

| Secret                 | Used for                                                                                             | How to make it                                 |
| ---------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `TURNSTILE_SECRET_KEY` | Checking Turnstile tokens on forms (S5)                                                              | From the Turnstile widget for that environment |
| `RATE_LIMIT_HMAC_KEY`  | Keyed hashes for rate-limit keys, so no IP address is stored (P3)                                    | `openssl rand -base64 32`                      |
| `EMAIL_LOG_HMAC_KEY`   | Keyed hashes in the email log (S3). Must be different from `RATE_LIMIT_HMAC_KEY`                     | `openssl rand -base64 32`                      |
| `AUTH_SECRET`          | Sealing the sign-in cookie and stored refresh tokens (#174, ADR-0012)                                | `openssl rand -base64 32`                      |
| `OIDC_CLIENT_SECRET`   | Sign-in through Kinmeet mail (#174, ADR-0012)                                                        | From that environment's client in Kinmeet mail |
| `SAFEGUARDING_KEY`     | Encrypting handed-over safeguarding items (#36, #95). The founder sets the live one                  | `printf 'v1.%s' "$(openssl rand -base64 32)"`  |
| `DATA_KEY`             | Standard-tier encryption of personal data at rest (plan 22, ADR-0015). The founder sets the live one | `printf 'v1.%s' "$(openssl rand -base64 32)"`  |
| `BLIND_INDEX_KEY`      | Blind indexes beside sealed values that must be looked up (ADR-0015). The founder sets the live one  | `openssl rand -base64 32`                      |

Every deployed environment is the one `platform` Worker, so every command names it the same way. Checked with Wrangler 4.173.1, with `NAME` standing for the secret:

```sh
# Live (production of `platform`).
openssl rand -base64 32 | bunx wrangler secret put NAME --env live --config wrangler.jsonc
# Every new Preview: the Preview base config, which each new Preview starts with.
openssl rand -base64 32 | bunx wrangler preview base-config secret put NAME --env live --config wrangler.jsonc
# The running staging Preview (`main`). This also makes a new deployment of that Preview.
openssl rand -base64 32 | bunx wrangler preview secret put NAME --name main --env live --config wrangler.jsonc
```

`--env live` is there only so Wrangler targets the Worker named `platform`: the `previews` block lives under `env.live` in `wrangler.jsonc`. It does not mean the value goes to live in the Preview commands. `--config wrangler.jsonc` makes Wrangler read the hand-kept file, because after a build it would otherwise read the generated one and ignore `--env` (ADR-0009). There is no `--env staging` any more (#199): it named a Worker, `kinmeet-staging`, that doesn't exist. **If Wrangler ever offers to create a new Worker, answer no**: the command names the wrong Worker, and saying yes leaves a stray Worker in the account.

**`SAFEGUARDING_KEY`** is different from the others (Nadia's condition 3 on #95). The founder generates and sets the live key themselves, with `wrangler secret put SAFEGUARDING_KEY --env live --config wrangler.jsonc` or in the dashboard, and keeps an offline copy in a password manager with MFA or on paper somewhere physically secure. It never goes in `vars`, the repository, a chat, an issue, an email or a cloud document, and no agent is ever asked to handle it. Losing it loses every record it encrypted. Staging and Previews each get their own key, generated the same way, holding made-up data only. The `v1.` prefix is the key version; a rotation adds `SAFEGUARDING_KEY_PREVIOUS` for a while ([runbook](runbooks/rotate-safeguarding-key.md)). It is not in `secrets.required`: without it, the safeguarding routes answer `503` and store nothing.

**`DATA_KEY`** and **`BLIND_INDEX_KEY`** are handled like `SAFEGUARDING_KEY` on live: the founder generates and sets them, keeps offline copies in the sealed record, and no agent handles them. Losing `DATA_KEY` loses every value sealed with it ([ADR-0015](adr/0015-standard-tier-encryption.md)). `DATA_KEY` must never be the same value as `SAFEGUARDING_KEY`: generate them separately. Staging and Previews each get their own made-up keys. A rotation adds `DATA_KEY_PREVIOUS` for a while ([runbook](runbooks/rotate-data-key.md)). Both are in live's `secrets.required`, so a live deploy fails until they are set (the founder set them on 15 December 2026). Previews don't check: without either one there, the public form routes and the response screens answer `503` and store or show nothing, and the daily re-sealing job fails with `reseal_keys_missing`.

Generate a fresh value for every environment and every secret; never reuse one. `TURNSTILE_SECRET_KEY` must be the real secret of that environment's own widget, never Cloudflare's always-pass test secret; only local runs and CI use the test keys. The public site keys are `NUXT_PUBLIC_TURNSTILE_SITE_KEY` in each environment's `vars`, and each widget's hostname list holds only its own environment's host. Previews get their secrets from the Preview base config (`wrangler preview base-config secret`), which every new Preview starts with, separately from production. `TURNSTILE_SECRET_KEY`, `RATE_LIMIT_HMAC_KEY` and `EMAIL_LOG_HMAC_KEY` are listed in `secrets.required` for local and live. The form routes read the first two. Nothing reads `EMAIL_LOG_HMAC_KEY` since the email sender was removed (#203), but it stays required until the mail work or the migration that drops `email_log` (#261). Live also requires `AUTH_SECRET` and `OIDC_CLIENT_SECRET` (#199): without them sign-in is off and every admin request answers `503`. A live deploy fails until every required secret is set.

### Local development

`wrangler dev` reads local values from `.dev.vars`, which is ignored and never committed. Use Cloudflare's dummy Turnstile keys (the always-passes test secret `1x0000000000000000000000000000000AA`) and `KINMEET_ENV=local`. With `KINMEET_ENV=local`, and only then, the form routes also accept what the dummy keys report from siteverify: the hostnames `localhost` or `example.com`, and the action `test`. Staging, Previews and live set `KINMEET_ENV` in `wrangler.jsonc`, so they always check the real hostname and the form's own action. A test checks that they refuse the dummy values.

## Logging (P5)

Workers Logs keep only what the code logs, which is errors without personal data. Invocation logs (one line per request, with its URL and headers) and traces are off, Logpush is off, and there are no Tail Workers. The same settings are repeated in each environment so they never depend on inheritance.

## Rules

- Only `env.live` may point at a `kinmeet-live` resource. `env.live.previews` never does, and a unit test (`tests/unit/config/previews.test.ts`) fails if it names a live database, namespace or bucket, or if its logging settings differ from production's.
- Previews don't inherit production settings ([Previews, configuration](https://developers.cloudflare.com/workers/previews/configuration/)), so the `previews` block repeats the P5 logging settings and every binding.
- Never copy live data into Previews. Test data is made up and obviously fake (handbook rule 2).
- `workers_dev` is off for `platform` (#199), so production is served on `kinmeet.org.uk` only, never also on `platform.kinmeet.workers.dev`, which would be a second, indexable copy of live (D-14). This takes effect at the next live release. `preview_urls` stays on. `preview_urls` is one switch for both `workers.dev` Preview URLs and Version URLs ([Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/)), so Previews can't be served on `workers.dev` without it. Version URLs run production versions, rolled-back ones included, with live bindings, and are public when enabled ([Version URLs, manage access](https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/#manage-access-to-version-urls)). The Access application over the Previews of `platform` must therefore also cover its Version URLs, and the team checks that a Version URL asks for sign-in before live holds real data. Preview URLs are public by default ([Previews, access control](https://developers.cloudflare.com/workers/previews/#access-control)), so the Access application over every Preview of `platform` must exist before Preview builds are switched on. `workers.dev` Preview URLs send `X-Robots-Tag: noindex`.
- Search engines index live's public pages only (D-14, #198). Live and every Preview run the same build, so this is decided per request from `KINMEET_ENV`, not by a build setting: `server/plugins/site-indexing.ts` turns indexing on through the `site-config:init` hook of `@nuxtjs/robots` (via `nuxt-site-config`) when `KINMEET_ENV` is `live`, and only then. On live, `/robots.txt` disallows `/f/`, `/admin`, `/helper`, `/api` and `/sign-in` (`NEVER_INDEXED` in `shared/indexing.ts`) and allows everything else, and those paths send `X-Robots-Tag: noindex, nofollow`. Pages that are not published yet still answer 404. Staging, every Preview and local runs send `X-Robots-Tag: noindex, nofollow` and a robots meta tag on every page, and their `/robots.txt` disallows everything. `site.url` is `https://kinmeet.org.uk` everywhere, so absolute and canonical URLs always name live. `tests/e2e/robots.spec.ts` checks a Preview and `tests/e2e/robots-live.spec.ts` checks live, on a local Worker run with `KINMEET_ENV=live`.
- Cloudflare runs Cron Triggers on production only ([Previews, limitations](https://developers.cloudflare.com/workers/previews/resources/#limitations)), so the deletion job never clears the shared Preview database. Empty and reseed it from time to time ([runbook](runbooks/reseed-previews.md)).
