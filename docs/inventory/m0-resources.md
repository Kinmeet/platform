# M0 resource inventory (15 December 2026)

What exists in the Kinmeet Cloudflare account (`0fa695ccf43f64b3eb9fae94520109b4`), compared with plan [16.4 Resources inventory](../plan/16-infrastructure-and-deploys.md#164-resources-inventory) and [environments.md](../environments.md). Secrets are in [m0-secrets.md](m0-secrets.md). The M0 exit status is at the [end of this page](#m0-exit-status).

**How it was taken:** read-only `GET` calls to the Cloudflare API for the Kinmeet account only, on 15 December 2026, by the DevOps Engineer (#295). D1 databases were listed by name, id and jurisdiction; no database was queried, exported or opened. Nothing was created, changed or deleted. Resource ids are not secrets ([environments.md](../environments.md)).

**Who acts on it:** deleting or changing a resource is the founder's (CLAUDE.md, standing go-ahead: only test resources are covered). Every row marked **Founder** is a founder action.

## Summary

| Area                 | Matches 16.4? | Main gap                                                                                                     |
| -------------------- | ------------- | ------------------------------------------------------------------------------------------------------------ |
| Workers              | Yes           | `platform-live` and `platform-staging` are already gone (#115). `workers.dev` still on for `platform` (#199) |
| D1                   | Yes           | `kinmeet-preview` still exists and is still bound by `env.staging` (#199)                                    |
| KV                   | Partly        | `kinmeet-preview` and three `*-receipts` namespaces left over; `RECEIPTS` not bound anywhere                 |
| R2                   | Yes           | `kinmeet-preview` left over; `kinmeet-live-backups` is due at M2c                                            |
| Queues               | No            | None of the four platform queues exist; nothing uses them yet                                                |
| Rate limiters        | Yes           | -                                                                                                            |
| Turnstile            | Partly        | Old `kinmeet-staging` widget left over; old hostnames on the live and Preview widgets                        |
| Access               | Partly        | Five old apps for `workers.dev` admin, safeguarding and the old staging Worker                               |
| Mail (second system) | Partly        | D1 `mailflare` and `mailflare-preview` were created **without** jurisdiction `eu`                            |

## Workers

| Worker                              | What it is                                                  | workers.dev                                              | Status                                                                                                                                          |
| ----------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `platform`                          | Live (production) and every Preview, staging included       | On, with Preview URLs (`*-platform.kinmeet.workers.dev`) | As planned. Switching `workers_dev` and `preview_urls` off is #199. Until then the Access condition in [deploys.md](../deploys.md) applies      |
| `kinmeet-mail`                      | Kinmeet mail, the second system (plan 16 note, 08.5 chunks) | Off                                                      | As the plan's note says                                                                                                                         |
| `platform-live`, `platform-staging` | The first two-Worker set-up                                 | -                                                        | **Gone.** Neither is in the account any more, so the Worker part of #115 is done. Their config, widgets and Access apps are still there (below) |

`platform` has 55 Previews. 26 of them were last deployed in October 2026, from branches that have long since merged. They share `kinmeet-staging` and hold no data of their own. **Founder:** decide whether to delete the stale Previews (Previews are not test resources made by an agent, so the standing go-ahead does not cover them).

### Workers Builds

| Worker         | Repository          | Production branch | Production deploy command                            | Previews                                                     | Build variables              |
| -------------- | ------------------- | ----------------- | ---------------------------------------------------- | ------------------------------------------------------------ | ---------------------------- |
| `platform`     | `Kinmeet/platform`  | `live`            | `scripts/d1-migrate.sh live && bunx wrangler deploy` | On: `scripts/d1-migrate.sh preview && bunx wrangler preview` | `CLOUDFLARE_ENV=live` (both) |
| `kinmeet-mail` | `Kinmeet/mailflare` | `nuxt`            | `bunx wrangler deploy`                               | Off                                                          | -                            |

Both builds use `bun install --frozen-lockfile && bun run build`. This matches [deploys.md](../deploys.md#how-workers-builds-is-set-up).

**Finding:** both Workers build with the same Workers Builds API token, named "platform-live build token". The security rule is one token per job. **Founder:** give `kinmeet-mail` its own build token, or accept the shared one until the mail system moves in (08.5) and record that.

### Custom domains and zones

| Hostname                 | Worker         | Notes                                                                                                          |
| ------------------------ | -------------- | -------------------------------------------------------------------------------------------------------------- |
| `kinmeet.org.uk`         | `platform`     | Live ([ADR-0014](../adr/0014-serve-on-kinmeet-org-uk.md))                                                      |
| `preview.kinmeet.org.uk` | `platform`     | Previews only (`enabled: false` for production in `wrangler.jsonc`); each at `<branch>.preview.kinmeet.org.uk` |
| `mail.kinmeet.org.uk`    | `kinmeet-mail` | Kinmeet mail                                                                                                   |

Zones on the account: `kinmeet.org.uk`, `kinmeet.org` and `kinmeet.uk`, all active. This matches the plan 16 note.

## D1

| Database            | Id                                     | Jurisdiction | 16.4                       | Status                                                                                                         |
| ------------------- | -------------------------------------- | ------------ | -------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `kinmeet-live`      | `3b253758-831e-4db9-bb90-fb4598f215db` | `eu`         | `DB`, live                 | Matches                                                                                                        |
| `kinmeet-staging`   | `18c80f5f-3c72-4781-8d38-98ef6cc4a096` | `eu`         | `DB`, staging and Previews | Matches                                                                                                        |
| `kinmeet-preview`   | `74454f75-8b40-44d7-ac02-e6145d9e8ff6` | `eu`         | Retired in M0 (16.1)       | **Retire.** Still bound by `env.staging.previews`; remove the config first (#199), then **Founder** deletes it |
| `mailflare`         | `0398d858-275a-4352-aaa9-0e07aaa8eb52` | **none**     | Mail system (plan 16 note) | **Not `eu`.** See below                                                                                        |
| `mailflare-preview` | `41b5856d-f2e1-4e41-be63-a7182d528fd3` | **none**     | Mail system (plan 16 note) | **Not `eu`.** See below                                                                                        |
| `SG_DB`, `VAULT_DB` | -                                      | -            | Created at M2c             | Not yet, as planned                                                                                            |

**Finding:** plan 16 says all storage uses jurisdiction `eu`, and [environments.md](../environments.md) explains that a jurisdiction can only be set when a resource is created. The two mail databases have none, so a location hint at most keeps them in Europe. **Founder and Head of Delivery:** decide whether to recreate them with jurisdiction `eu` now or as part of moving mail into the platform (08.5). This is a question, not a change made here.

## KV

| Namespace                                                                            | Id                                                                                                                                             | 16.4                          | Status                                                                                                              |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `kinmeet-live`                                                                       | `90bba5907a604bc49aead31e93c939fc`                                                                                                             | `KV`, live                    | Matches                                                                                                             |
| `kinmeet-staging`                                                                    | `5a9d7b8c548a4c3a8d596eec650a474b`                                                                                                             | `KV`, staging and Previews    | Matches                                                                                                             |
| `kinmeet-live-receipts`                                                              | `94c4f3e1ef6c402092221decd4e4373c`                                                                                                             | `RECEIPTS`, live              | **Exists but not bound** in `wrangler.jsonc`. Keep until the receipts work decides (16.4 folds staging's into `KV`) |
| `kinmeet-staging-receipts`                                                           | `ebb759901980452ab6415f7aeb1dff99`                                                                                                             | Retire (fold into `KV`)       | **Founder:** delete once confirmed unused                                                                           |
| `kinmeet-preview`                                                                    | `87dfe82d807e49cf945334fbd17d7b26`                                                                                                             | Retired in M0                 | **Founder:** delete after #199 removes the binding                                                                  |
| `kinmeet-preview-receipts`                                                           | `3119a6ddccfe45c6910468d4685cd186`                                                                                                             | Retired in M0                 | **Founder:** delete                                                                                                 |
| `mailflare-kv`, `mailflare-cache`, `mailflare-preview-kv`, `mailflare-preview-cache` | `38dde21dc7c04bc3bdda7d233cb8febb`, `dc1a50d4e4454d9aa2f6e7dc2dc810b5`, `959a8f3d109a4c3ab2f11a246bf419ff`, `1a7931e68a7848099141e8107083816e` | Mail system (four namespaces) | Matches the plan 16 note                                                                                            |

## R2

Every bucket is in the EU jurisdiction; none exists outside it.

| Bucket                               | 16.4                       | Status                                                       |
| ------------------------------------ | -------------------------- | ------------------------------------------------------------ |
| `kinmeet-live`                       | `R2`, live                 | Matches                                                      |
| `kinmeet-staging`                    | `R2`, staging and Previews | Matches                                                      |
| `kinmeet-preview`                    | Retired in M0              | **Founder:** empty and delete after #199 removes the binding |
| `kinmeet-live-backups`               | `BACKUPS`, live, M2c       | Not yet, as planned (M2c-4)                                  |
| `mailflare-raw`, `mailflare-preview` | Mail system                | Matches the plan 16 note                                     |

## Queues

| 16.4 expects                                           | Found | Status                                                                                                                                                 |
| ------------------------------------------------------ | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `kinmeet-staging-jobs`, `kinmeet-staging-email-events` | No    | **Gap.** Nothing in `wrangler.jsonc` or the code uses a queue yet. Create with the work that needs them (mail, M1-5), through a reviewed config change |
| `kinmeet-live-jobs`, `kinmeet-live-email-events`       | No    | As above                                                                                                                                               |

The account has seven mail queues (`mailflare-agent`, `-inbound`, `-inbound-dlq`, `-outbound`, and `mailflare-preview-agent`, `-inbound`, `-outbound`), matching the plan 16 note.

## Rate limiters

From `wrangler.jsonc` (the API has no list for them): live uses namespaces 1301 and 1302, Previews of `platform` 1401 and 1402. This matches 16.4. The old staging (110x) and old Previews (120x) ids go with `env.staging` (#199).

## Turnstile

| Widget            | Hostnames                                                                             | Status                                                                                     |
| ----------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `kinmeet-live`    | `kinmeet.org.uk`, `platform.kinmeet.workers.dev`, `platform-live.kinmeet.workers.dev` | **Founder:** remove the two `workers.dev` hostnames once #199 switches `workers.dev` off   |
| `kinmeet-preview` | `preview.kinmeet.org.uk`, `kinmeet.workers.dev`                                       | Used by every Preview. Remove `kinmeet.workers.dev` after #199                             |
| `kinmeet-staging` | `platform-staging.kinmeet.workers.dev`                                                | **Founder:** delete; its Worker is gone. Its site key is still in `env.staging` until #199 |

16.4 says staging and Previews use a "test widget". In practice, and as [environments.md](../environments.md#secrets) requires, they use their own real widget; only local runs and CI use Cloudflare's test keys. **Head of Delivery:** the 16.4 wording needs updating.

## Access

| Application                                | Covers                                                                      | Policies | Status                                                                                                                                  |
| ------------------------------------------ | --------------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| platform Previews (preview.kinmeet.org.uk) | `*.preview.kinmeet.org.uk`, `preview.kinmeet.org.uk`                        | 1        | Matches 16.4                                                                                                                            |
| platform Previews                          | The Previews of the `platform` Worker on `workers.dev`                      | 1        | Needed until #199 switches `workers.dev` and `preview_urls` off (see [deploys.md](../deploys.md#access-over-previews-and-version-urls)) |
| platform admin                             | `platform.kinmeet.workers.dev/admin` and `/api/admin`                       | 1        | **Retire.** 16.4: live has no Access, sign-in is in the app (ADR-0012). **Founder:** delete after #199                                  |
| platform safeguarding                      | `platform.kinmeet.workers.dev/safeguarding` and `/api/safeguarding`         | 0        | **Retire,** as above                                                                                                                    |
| platform-staging admin                     | `platform-staging.kinmeet.workers.dev/admin` and `/api/admin`               | 1        | **Founder:** delete; its Worker is gone                                                                                                 |
| platform-staging safeguarding              | `platform-staging.kinmeet.workers.dev/safeguarding` and `/api/safeguarding` | 0        | **Founder:** delete                                                                                                                     |
| platform-staging Previews                  | The Previews of the old `platform-staging` Worker                           | 1        | **Founder:** delete                                                                                                                     |

Version URLs can't be checked from the API. The check in [deploys.md](../deploys.md#access-over-previews-and-version-urls) (a request with no Access cookie must answer `302`) still applies until #199.

## Founder actions

None of these was done by an agent. Each is destructive, so each needs the founder.

1. After #199 merges: delete D1 `kinmeet-preview`, KV `kinmeet-preview` and `kinmeet-preview-receipts`, and R2 `kinmeet-preview`.
2. Delete KV `kinmeet-staging-receipts` once confirmed unused; decide on `kinmeet-live-receipts` with the receipts work.
3. Delete the Turnstile widget `kinmeet-staging`; after #199, remove the `workers.dev` hostnames from `kinmeet-live` and `kinmeet-preview`.
4. Delete the Access apps "platform-staging admin", "platform-staging safeguarding" and "platform-staging Previews" now; "platform admin", "platform safeguarding" and "platform Previews" after #199.
5. Decide on the 26 Previews last deployed in October 2026.
6. Give `kinmeet-mail` its own Workers Builds token, or record why it shares one.
7. With the Head of Delivery: recreate D1 `mailflare` and `mailflare-preview` with jurisdiction `eu`, now or with the mail move.

## M0 exit status

The checklist is in [plan 19](../plan/19-delivery-plan.md) (M0).

| Item                                                             | Status      | Evidence and what is left                                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Founder has approved this plan and decided D-01, D-02, D-03      | Done        | [20 Open decisions](../plan/20-open-decisions.md): D-01 approved, D-02 decided, D-03 done (Workers Paid), all on 15 December 2026                                                                                                                                                                |
| Every module is marked keep, rework or remove, with issues filed | Done        | [M0 audit summary](../plan/m0-audit/00-summary.md) and its four reports; issues filed with the `m0-audit` label                                                                                                                                                                                  |
| CI runs every test in 17.2 and is green on `main`                | **Not yet** | See the table below                                                                                                                                                                                                                                                                              |
| Resource inventory matches 16.4; retired resources removed       | **Not yet** | This page. The old Workers are gone; the founder actions above remain, and the platform queues don't exist yet                                                                                                                                                                                   |
| Secrets inventory matches 14.6 for staging and live              | **Partly**  | [m0-secrets.md](m0-secrets.md): every secret the code reads is set on live and on Previews. Open: two plan names differ from the code (`DATA_KEY_V1`, `BIDX_KEY`), there is no agreed way to set `SAFEGUARDING_KEY` on Previews (question 2, #300), and `REVIEWER_TOKEN`'s expiry is unconfirmed |
| Runbooks for release, restore and rotate exist                   | Done        | [release](../runbooks/release.md), [restore](../runbooks/restore-backup.md), [rotate](../runbooks/rotate-secrets.md) (with [the safeguarding key](../runbooks/rotate-safeguarding-key.md))                                                                                                       |

### Plan 17.2 tests in CI

| Rule (17.2)                                 | On `main` today                                                                                                                               | Gap                                                                    |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| No third-party requests                     | Yes: `tests/e2e/no-third-party.spec.ts`                                                                                                       | -                                                                      |
| Terminology                                 | Partly: `bun run check:copy` covers the translation files only                                                                                | Docs and seeds in PR #246; README, CLAUDE.md and rules in #285         |
| No personal data in fixtures                | No                                                                                                                                            | Email rule in PR #246; phone numbers and names in #284                 |
| Every route checks permissions              | Partly: admin guard and safeguarding role tests (`tests/unit/server/utils/admin/guard.test.ts`, `tests/unit/server/api/safeguarding.test.ts`) | No route scanner or full role matrix yet (#204, with P4 roles in #165) |
| Every personal-data table has retention     | Yes: `tests/unit/server/utils/retention.test.ts`, `tests/unit/server/tasks/delete-expired.test.ts`                                            | -                                                                      |
| How we handle data page matches code        | Partly: `tests/unit/i18n/privacy-copy.test.ts`, `tests/unit/forms-engine/policy.test.ts`                                                      | No snapshot from `purposes.ts` yet (#204)                              |
| Safeguarding plaintext never reaches server | Not due until M2c                                                                                                                             | -                                                                      |
| Interim store hand-over                     | Yes: `tests/unit/server/safeguarding/handover.test.ts`                                                                                        | -                                                                      |
| Audit before open                           | Yes: `tests/unit/server/safeguarding/store.test.ts` (a failed audit write refuses the read)                                                   | -                                                                      |
| Headers                                     | Yes: `tests/unit/server/utils/security-headers.test.ts`                                                                                       | -                                                                      |
| Accessibility                               | Yes: `tests/e2e/accessibility.spec.ts`                                                                                                        | Address and date-time questions in #276                                |
| No JS fallback                              | Yes for read pages: `tests/e2e/no-javascript.spec.ts` (#267)                                                                                  | Form posts: question in #287; loading fallback bug in #288             |
| Coverage (17.4)                             | Measured in CI (`bun run test:coverage`)                                                                                                      | Thresholds in PR #290; `shared/forms` below 90% in #286                |
