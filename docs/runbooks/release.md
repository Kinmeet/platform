# Release to live

- **Who may do this:** the founder merges. Anyone on the team may prepare the release pull request and check the result.
- **Access needed:** GitHub admin on `Kinmeet/platform` (to update the protected `live` branch); for a release with a migration, Wrangler signed in to the Kinmeet Cloudflare account with D1 read.
- **Time needed:** 20 minutes, plus the build (about 5 minutes)
- **Last tested:** first written 15 December 2026 (#202), from the release in #189. Not yet followed step by step.

How releases fit with the rest of the pipeline is in [deploys.md](../deploys.md). Plan: [16.2](../plan/16-infrastructure-and-deploys.md#162-pipeline) and [18.3](../plan/18-operations-and-continuity.md#183-runbooks).

## When to use this

When `main` holds changes that should reach https://kinmeet.org.uk. Every live release needs the founder's approval (firm rule 6); the founder's merge into `live` is that approval.

## Before you start

- CI is green on the latest commit of `main`, and the Workers Builds build of `main` succeeded.
- Nobody is in the middle of a merge to `main`. Releasing a moving target makes the release notes wrong.
- You know whether the release holds a **migration** (a new file in `migrations/db/`) or needs a **new secret** or binding (a change to `wrangler.jsonc` or `secrets.required`). Find out with:

  ```sh
  git fetch origin main live
  git log --oneline --first-parent origin/live..origin/main
  git diff --stat origin/live origin/main -- migrations/ wrangler.jsonc
  ```

## Steps

1. **Open the release pull request.** On GitHub, open a pull request from `main` into `live`. Title it `Release <date>`, for example `Release 16 December 2026`. In the description:
   - list the pull requests it brings in (from the `git log` above);
   - say whether it holds a migration, and name each file;
   - name any new secret the founder must set first, never its value.
2. **Check staging.** Open https://preview.kinmeet.org.uk (it asks for the team's Access sign-in) and check the changed pages and admin screens work. Staging runs exactly the code on `main`, against made-up data.
3. **Set any new secret first.** If the release needs a new live secret, the founder sets it on `platform` before merging (see [environments.md](../environments.md#secrets)). A secret listed in `secrets.required` that is missing makes the deploy fail, which is safe but wastes a build.
4. **If the release drops data, record a Time Travel bookmark** (optional for other migrations; [migrations rule 5](migrations.md#the-rules)). The founder runs, on their own machine, just before merging:

   ```sh
   bunx wrangler d1 time-travel info kinmeet-live --env live --config wrangler.jsonc
   ```

   Copy the bookmark and the time (UTC) it was taken into a comment on the release pull request. A bookmark is not a secret. Agents can't run this on live; the hooks refuse every `time-travel` command on a live database. If it was forgotten, the bookmark for a time can still be found later with `--timestamp`, for up to 30 days.

5. **Check every migration is safe for the code already on live.** The migration runs before the new code is deployed, and a rollback leaves it in place ([migrations runbook](migrations.md)). A migration that drops or renames something the live code still uses must not go in this release.
6. **Merge.** The founder merges the pull request with **Create a merge commit**. Never squash or rebase: `live` must hold the same commits as `main`, or the next release shows false differences.
7. **Watch the build.** The Workers Builds check on the merge commit (or **Workers & Pages**, `platform`, **Deployments** in the dashboard) shows the build. Its deploy command applies the live migrations, then deploys. If a migration fails, nothing is deployed.

## Check it worked

- The **Check deployed site** workflow on GitHub Actions passes for `live`. It checks that https://kinmeet.org.uk answers 200 with the security headers.
- Open https://kinmeet.org.uk and the pages the release changed. Sign in at https://kinmeet.org.uk/admin and open the forms list.
- For a release with a migration: `bunx wrangler d1 migrations list kinmeet-live --env live --remote --config wrangler.jsonc` says there are no migrations left to apply. Agents may run this one.
- Add a last comment to the release pull request: the version id deployed (from **Deployments**) and "checked".

## If something goes wrong / how to undo

- **The build failed before deploying:** live still runs the previous version, so nothing is broken. Read the build log. Fix the cause with a normal pull request to `main`, then release again. If a migration failed, follow [migrations](migrations.md#if-a-migration-fails-on-live).
- **The site is broken after the deploy:** follow the [rollback runbook](rollback.md). Roll back the code; never roll back the database as a first step.
