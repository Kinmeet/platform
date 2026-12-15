# Deploys, releases and rollback

How code reaches Cloudflare today, how a release reaches live, and how to undo one. The reasoning is in [ADR-0001](adr/0001-deploys-with-workers-builds.md) (Workers Builds and Previews), [ADR-0009](adr/0009-adopt-nuxthub.md) (how a build picks its environment) and [ADR-0014](adr/0014-serve-on-kinmeet-org-uk.md) (hostnames). The plan behind it is [16 Infrastructure and deploys](plan/16-infrastructure-and-deploys.md) and [18 Operations and continuity](plan/18-operations-and-continuity.md). Resources, ids and secrets are listed in [environments.md](environments.md).

Cloudflare Workers Builds does every deploy. GitHub Actions only runs CI and the post-deploy check, and holds no Cloudflare token.

## Where the code runs

There is one Worker, `platform`. Production is live; every other branch gets a Preview of it.

| Where                       | URL                                                                                      | Built from                 | Data                              | Who can open it                                                    |
| --------------------------- | ---------------------------------------------------------------------------------------- | -------------------------- | --------------------------------- | ------------------------------------------------------------------ |
| Local                       | `http://localhost:3000`                                                                  | your machine               | local simulation, made-up         | you                                                                |
| Branch Previews             | `https://<branch>.preview.kinmeet.org.uk`, posted on each pull request                   | every branch except `live` | shared `kinmeet-staging`, made-up | the team, through a Cloudflare Access app over the Preview domains |
| Staging (Preview of `main`) | https://preview.kinmeet.org.uk, which redirects to `https://main.preview.kinmeet.org.uk` | `main`                     | shared `kinmeet-staging`, made-up | the team, through the same Access app                              |
| Live                        | https://kinmeet.org.uk (admin at `/admin`, signed in through Kinmeet mail, ADR-0012)     | `live`                     | `kinmeet-live`, real              | the public; admin pages need a Kinmeet mail sign-in and a role     |

- **Staging is the Preview of `main`.** It is not a separate Worker. Every Preview, staging included, uses the bindings in the `previews` block of `env.live` in `wrangler.jsonc`, which name only made-up-data resources. A unit test fails if that block names a live resource.
- **Sign-in.** Admin sign-in is OIDC through Kinmeet mail ([ADR-0012](adr/0012-sign-in-through-kinmeet-mail.md)), with its own client per environment ([admin.md](admin.md)). Cloudflare Access no longer guards admin paths on live. Access is used only to keep Previews, staging included, to the team.
- **Scheduled jobs** (the daily deletion job) run on live only, because Cloudflare runs Cron Triggers on production only ([Previews, limitations](https://developers.cloudflare.com/workers/previews/resources/#limitations)). Empty the shared Preview database from time to time ([runbook](runbooks/reseed-previews.md)).
- **workers.dev.** `workers_dev` is off for live (#199), so `platform.kinmeet.workers.dev` stops answering at the first live release after that merged; it would otherwise be a second, indexable copy of live (D-14). `preview_urls` is still on, so workers.dev Preview URLs and Version URLs still answer ([ADR-0014](adr/0014-serve-on-kinmeet-org-uk.md)). Don't link to them. Until `preview_urls` is off, the Access condition below applies.
- **Old Workers.** `platform-staging` and `platform-live`, from the first two-Worker setup, are being retired. Their config (`env.staging`, `kinmeet-preview`) is gone from `wrangler.jsonc` (#199), so a build of `platform-staging` now stops at the build check; deleting the Workers and their resources is the founder's (#115). Nothing new depends on them.

## Access over Previews and Version URLs

**Condition, until `preview_urls` is switched off on `platform`:** the team's Cloudflare Access app must cover `*-platform.kinmeet.workers.dev` as well as `*.preview.kinmeet.org.uk` and `preview.kinmeet.org.uk`.

- `preview_urls: true` is one switch for two things ([Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/)): workers.dev Preview URLs (`<branch>-platform.kinmeet.workers.dev`) and **Version URLs** (`<version-prefix>-platform.kinmeet.workers.dev`).
- **Version URLs serve production versions, older ones included, with live bindings**, and are public unless Access covers them ([Version URLs, manage access](https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/#manage-access-to-version-urls)). Without Access, anyone with the URL could reach live data through an old version.
- Preview URLs are public by default too ([Previews, access control](https://developers.cloudflare.com/workers/previews/#access-control)).

**How to check it** (after any change to the Access app or to `preview_urls`, and before live holds new kinds of real data): send a request with no Access cookie to a Version URL of the current live version (from **Deployments**) and to a workers.dev Preview URL, for example:

```sh
curl -sI https://<version-prefix>-platform.kinmeet.workers.dev/ | grep -iE '^(HTTP|location)'
```

Each must answer `302` with a `location` on the team's Access sign-in domain (`*.cloudflareaccess.com`). A `200`, or a page from the app, means the URL is open: tell the founder at once, and don't put new kinds of real data on live until it is fixed.

## The path of a change

```mermaid
flowchart LR
  PR[Pull request] --> CI[GitHub Actions CI]
  PR --> PV[Preview of the branch]
  CI --> RV[Reviews]
  RV --> MAIN[Merge to main]
  MAIN --> STG[Build of main: migrate the shared Preview database, update staging]
  STG --> REL[Release pull request, main into live]
  REL --> LIVE[The founder merges: build of live migrates kinmeet-live, then deploys]
  LIVE --> CHK[Check deployed site workflow]
```

1. **Pull request.** CI runs lint, type check, unit and Worker tests, the build, end-to-end tests, the accessibility scan, the no-third-party test and the copy check. Workers Builds builds a Preview of the branch at the same time and posts its URL. A branch that adds a migration runs on `main`'s schema until it merges (see [Migrations](#migrations)).
2. **Merge to `main`.** The `main` ruleset lets nothing merge until CI passes. Workers Builds then applies any new migrations to the shared Preview database and updates the Preview of `main`, which is staging. This is the automatic staging deploy that firm rule 6 describes.
3. **Release to live.** Only the founder can update the protected `live` branch. A release is the founder merging `main` into `live` with a merge commit. Workers Builds then migrates `kinmeet-live` and deploys `platform`. Steps: [release runbook](runbooks/release.md).
4. **Check.** When the Workers Builds check run on `live` succeeds, the **Check deployed site** workflow (`scripts/check-deployed.sh`) loads https://kinmeet.org.uk and checks it answers with the security headers. It also loads the home, say hello and a role page and fails on any script from another origin (Turnstile's only on the form page), any `/cdn-cgi/` script the zone could inject, any script without the response's nonce, and robots headers or `robots.txt` that don't match D-14. Previews sit behind Access, so a GitHub runner can't load them.

## How Workers Builds is set up

The settings live in the Cloudflare dashboard (**Workers & Pages**, `platform`, **Settings**, **Build**), not in the repository. They are recorded here so they can be checked and rebuilt.

| Setting           | Value                                                                     |
| ----------------- | ------------------------------------------------------------------------- |
| Repository        | `Kinmeet/platform`, root directory `/`                                    |
| Production branch | `live`                                                                    |
| Preview builds    | on, for every other branch                                                |
| Build command     | `bun install --frozen-lockfile && bun run build`                          |
| Deploy command    | `scripts/d1-migrate.sh live && bunx wrangler deploy`                      |
| Preview command   | `scripts/d1-migrate.sh preview && bunx wrangler preview`                  |
| Build variables   | `CLOUDFLARE_ENV=live` and `SKIP_DEPENDENCY_INSTALL=1`                     |
| API token         | the build token Cloudflare creates; no Cloudflare token is kept in GitHub |

- **`CLOUDFLARE_ENV=live` for every build.** NuxtHub turns on Nitro's `deployConfig`, so `bun run build` writes `.output/server/wrangler.json` from `wrangler.jsonc`, flattening one environment into it ([ADR-0009](adr/0009-adopt-nuxthub.md)). After a build, Wrangler's `deploy`, `versions` and `preview` commands read that generated file and ignore `--env`. So the environment comes only from `CLOUDFLARE_ENV`, and production and Previews both use `live`, which carries the `previews` block. A build check stops any Workers Builds build whose `CLOUDFLARE_ENV` is not `live`, so the local config can never ship.
- **The migration runs first.** The deploy command applies live migrations, and `&&` means the new code is deployed only if they succeed. So the database can be ahead of the code (a migration ran, then the deploy failed), but never behind it. This is why every migration must work with the code already on live.
- **The generated config is checked.** CI builds for live and compares the generated bindings with `scripts/generated-config.live.json` (`bun run check:generated-config`). After a reviewed binding change, refresh it with `bun run check:generated-config --update` after a live build, and commit it in the same pull request.
- **Hand-run Wrangler commands** that name an environment pass `--config wrangler.jsonc`, so `--env` is honoured. That covers `d1`, `secret` and `preview` commands. They name `--env live`, which only picks the `platform` Worker, also for its Previews ([environments.md](environments.md#secrets)). There is no `--env staging` any more (#199). If Wrangler ever offers to create a new Worker, answer no.
- **Live is never deployed by hand.** After a build for live, the Bash hook refuses any `wrangler deploy` (a `--dry-run` is fine), because the generated config would deploy live whatever the command says. Rebuild with `bun run build` and no `CLOUDFLARE_ENV` to go back to the local config. Never delete `.output` to get past the hook.

## Releasing to live

Only the founder releases. Anyone on the team can prepare the release pull request. The full steps, including the Time Travel bookmark, are in the [release runbook](runbooks/release.md). In short:

1. Open a pull request from `main` into `live`, list what changed, and flag any migration or new secret.
2. Check staging and CI on `main`.
3. If the release has a migration, the founder records a D1 Time Travel bookmark of `kinmeet-live` in the pull request before merging.
4. The founder merges with **Create a merge commit**, never squash or rebase, so `live` and `main` keep the same commits.
5. Watch the build, then the **Check deployed site** workflow, and check the site by hand.

## Migrations

Database changes ship only as versioned D1 migrations in `migrations/db/`, applied by the builds. They are **forward-only**: a migration is never undone, only followed by another one. Write them with the `kinmeet-new-migration` skill. Where each one runs:

| Database                | Applied by                                                                   | When                                   |
| ----------------------- | ---------------------------------------------------------------------------- | -------------------------------------- |
| Local                   | `bun run db:migrate:local`; unit tests apply them in setup                   | when you run it                        |
| Shared Preview database | `scripts/d1-migrate.sh preview`, through `wrangler.preview-migrations.jsonc` | builds of `main` only                  |
| `kinmeet-live`          | `scripts/d1-migrate.sh live`, in the live deploy command                     | each release, before the new code runs |

Never apply a migration to live by hand; the hooks refuse it. Details, and how to change a schema in steps that stay compatible: [migrations runbook](runbooks/migrations.md).

## Rolling back

Roll back **code**, never the database.

- **Code:** in the Cloudflare dashboard, open **Workers & Pages**, `platform`, **Deployments**, and roll back to the last good version. That is fast, but the next build of `live` deploys whatever is on `live` again, so follow it with a revert pull request on `main` and a new release.
- **Database:** migrations stay applied. The older code must therefore still work with the newer schema, which the expand-then-contract rule makes sure of. A data problem is fixed forward with a new migration. A D1 Time Travel restore of live is a last resort for lost or corrupted data, is founder-only, and also rolls back every write since the bookmark, safeguarding records included.

Full steps: [rollback runbook](runbooks/rollback.md).

## Preview clean-up

Each branch keeps its Preview after the branch is deleted. The account is on Workers Paid, so a Worker can have up to 500 Previews ([Previews, limits](https://developers.cloudflare.com/workers/previews/#limits)). Delete a Preview once its branch is merged or abandoned. `--name` is the Preview's name, which is the branch name with each `/` turned into `-`; for example, the branch `platform/202-docs-refresh` has the Preview `platform-202-docs-refresh`:

```sh
bunx wrangler preview delete --name platform-202-docs-refresh --env live --config wrangler.jsonc
```

Deleting a throwaway Preview is covered by the founder's standing go-ahead ([handbook section 8](handbook.md#8-standing-go-ahead-from-the-founder-28-october-2026)).

## History

The steps that moved the platform from two Workers to one (#115) were in this file until 15 December 2026. They are in the [file's history](https://github.com/Kinmeet/platform/blob/40efd777363630a9746039ab2477dfda3f438041/docs/deploys.md#moving-to-one-worker-the-founder), and what is left of them is tracked on #115. The original two-Worker setup (#8) is in earlier history.
