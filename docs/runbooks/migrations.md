# D1 migrations

- **Who may do this:** anyone on the team writes and merges migrations through pull requests. Only the builds apply them to real databases; live migrations run only with a release the founder approves.
- **Access needed:** none to write one. Wrangler signed in to the Kinmeet account with D1 read to check the state of a remote database.
- **Time needed:** varies
- **Last tested:** written 15 December 2026 (#202) from the current scripts; the build steps run on every merge and release.

Writing the SQL: use the `kinmeet-new-migration` skill (`.claude/skills/kinmeet-new-migration/SKILL.md`). This runbook covers where migrations run, the forward-only rule, and what to do when one goes wrong. Background: [deploys.md](../deploys.md#migrations) and plan [16.2](../plan/16-infrastructure-and-deploys.md#162-pipeline).

## Where migrations run

Migrations live in `migrations/db/` and are applied by `wrangler d1 migrations apply`, which records each one in the database so it runs once.

| Database                                    | Applied by                                                                                          | When                                                          |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Local (`--local`)                           | `bun run db:migrate:local`                                                                          | when you run it                                               |
| Unit tests                                  | `applyD1Migrations` in the Workers pool setup                                                       | every test run                                                |
| Shared Preview database (`kinmeet-staging`) | `scripts/d1-migrate.sh preview` in the Preview command, through `wrangler.preview-migrations.jsonc` | builds of `main` only; other branches skip it                 |
| `kinmeet-live`                              | `scripts/d1-migrate.sh live` in the deploy command                                                  | each release, before `wrangler deploy`; no deploy if it fails |

- A branch Preview runs on `main`'s schema until it merges. So a branch whose code needs its own migration can't be fully checked on its Preview; the unit tests cover it.
- **Never apply a migration to a remote database by hand.** The hooks refuse remote `migrations apply`, and every command on a live database except `migrations list` and `info` ([privacy rule](../../.claude/rules/privacy.md)).

## The rules

1. **Forward-only.** Never edit, rename, reorder or delete a migration once it has merged (the one exception is below, under [If a migration fails on live](#if-a-migration-fails-on-live)). To change something, write a new migration.
2. **Every migration works with the code already on live.** It runs before the new code is deployed, and a rollback leaves it in place. So a release may only add things the current code ignores: new tables, new nullable or defaulted columns, new indexes.
3. **Change a schema in steps (expand, then contract),** each in its own release. **Relaxed until the first public meet is announced** (the founder, 16 December 2026): expand and contract may share one release when the migration copies the data across in the same file, and the release pull request names every table or column it drops. Rule 2 still applies to anything the release doesn't change. The steps:
   1. **Expand:** add the new table or column. Release.
   2. **Move:** code writes to both and reads the new one; a migration copies the old data across if needed. Release.
   3. **Contract:** once no live code uses the old table or column, drop it. Release.

   Renaming a column, making a column `NOT NULL`, or splitting a table all follow these steps.

4. **Destructive steps** (dropping a table or a column with data) need a note in the pull request and must be named on the release pull request. The founder's merge of the release is the agreement. Until the first public meet is announced, they may share a release with other changes.
5. **A release that drops data gets a Time Travel bookmark** of `kinmeet-live` before the merge ([release runbook](release.md), step 4). For other releases with a migration it is optional: the bookmark for a time can be found later with `--timestamp`, for up to 30 days.
6. **Never name `safeguarding_items` in a hand-run command** on any real database ([safeguarding data rule](../../.claude/rules/safeguarding-data.md)). Its schema changes only through reviewed migrations.

## Check the state of a database

```sh
# Live: which migrations have run. Agents may run this.
bunx wrangler d1 migrations list kinmeet-live --env live --remote --config wrangler.jsonc

# The shared Preview database.
bunx wrangler d1 migrations list PREVIEW_DB --remote --config wrangler.preview-migrations.jsonc
```

Always pass `--config`: after a build, Wrangler reads the generated config and ignores `--env` ([ADR-0009](../adr/0009-adopt-nuxthub.md)).

## If a migration fails on live

The deploy command stops at the failed migration, so the new code is not deployed and live keeps running the previous version. Wrangler applies migrations in order and records only those that succeed. Cloudflare's documentation says a migration that errors is rolled back, and the migrations before it stay applied ([`d1 migrations apply`](https://developers.cloudflare.com/workers/wrangler/commands/d1/#d1-migrations-apply)). So the failed file and any after it are neither recorded nor applied.

1. Don't run anything on the live database by hand. Tell the founder and the Tech Lead on the release pull request, with the error from the build log (no data).
2. Find out why it failed on live when it passed on the Preview database. Usually live has data the made-up data didn't (duplicates against a new unique index, nulls against a new `NOT NULL`).
3. Fix it with a pull request to `main`. The next live build retries the failed file, so that file has to succeed on live. This is **the one exception** to "never edit a merged migration", because live never recorded the file. The same exception is in the `kinmeet-new-migration` skill. It is allowed only under all of these conditions:
   - **The Tech Lead agrees** on the pull request. Treat it as a destructive step (rule 4): the usual fix cleans or rewrites live rows before the schema change, in the same file.
   - **The clean-up runs first on live.** The Preview database has already recorded the original file under that name and won't run the edited one, so no remote database runs the new SQL before live does. Test it against made-up data shaped like the failure, in the unit tests.
   - **The SQL is safe to re-run.** The rollback described above should mean nothing from the failed attempt stuck, but write the edited file so it also works if part of it did: `CREATE ... IF NOT EXISTS`, `DROP ... IF EXISTS`, and clean-up statements that change nothing the second time.
   - **It never names `safeguarding_items`.**
   - **The release pull request flags it**, so the founder sees it before merging, and the founder records a fresh Time Travel bookmark first ([release runbook](release.md), step 4).
   - **Any clean-up of live rows is reported as counts only** on the release pull request (for example "removed 3 duplicate rows"), never their content.
   - The edited file must leave live and the Preview database with the same schema.
4. Release again with the [release runbook](release.md).
5. If a migration ran but left live data wrong, fix it forward with another migration. A Time Travel restore is founder-only and the last resort ([rollback runbook](rollback.md#last-resort-restore-live-data-with-time-travel)).
