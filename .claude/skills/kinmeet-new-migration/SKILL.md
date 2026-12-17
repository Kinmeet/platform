---
name: kinmeet-new-migration
description: Add or change a Kinmeet D1 database schema safely with a versioned Wrangler migration. Use whenever a change needs a new table, column, index or data fix in D1.
---

# Kinmeet new D1 migration

Database changes happen only through versioned migrations in `migrations/<binding>/`, one folder per D1 binding (see ADR-0002). They run on staging first, then live with the release.

## 1. Before writing SQL

- Check the data against the data map with `kinmeet-privacy-check` if it holds personal data. No new kind of personal data without a decision.
- Decide the retention timestamp the deletion job will use (for example `created_at`, `decided_at`, `left_at`).
- Sensitive fields (P5) are stored as ciphertext: use `BLOB` or `TEXT` columns named `*_ciphertext`, never plain values.

## 2. Create the migration

```sh
bunx wrangler d1 migrations create DB <short_snake_case_description> --config wrangler.jsonc
```

Always pass `--config wrangler.jsonc` to `wrangler d1 migrations`: after a build, Wrangler reads the generated config and ignores `--env` (ADR-0009). Wrangler is the only tool that applies migrations; never run `drizzle-kit push`, `migrate` or `drop` (the hooks refuse them). Phase 2 of ADR-0009 adds `drizzle-kit generate` as a way to write the SQL.

This creates the next numbered file (for example `0003_add_hello_messages.sql`) in the binding's `migrations_dir`. Never rename, reorder or edit a migration that has been merged; write a new one. The one exception is a migration that failed on live, which live never recorded. It may be edited only with the Tech Lead's agreement, flagged in the release pull request, after the founder records a fresh Time Travel bookmark, with SQL that is safe to re-run, never naming `safeguarding_items`, and with any clean-up of live rows reported as counts only. That clean-up runs first on live, because the Preview database has already recorded the original file. A Time Travel restore is founder-only. Follow [docs/runbooks/migrations.md](../../../docs/runbooks/migrations.md#if-a-migration-fails-on-live).

## 3. Write the SQL

- Start with a comment saying what the migration does and why, in British English.
- Use `STRICT` tables, explicit `NOT NULL`, `CHECK` constraints for enums, and `INTEGER` Unix-epoch seconds or ISO 8601 `TEXT` for times (follow the existing convention in the folder).
- Primary keys are random ids (for example `TEXT` UUIDs), never sequential numbers exposed in URLs.
- Add indexes for the columns the deletion job and common queries filter on.
- Changing a column in SQLite means create-new, copy, drop, rename. Do it in one migration and keep the data.
- Destructive steps (dropping a table or column with data) need a note in the PR and must be named on the release pull request ([migrations runbook](../../../docs/runbooks/migrations.md#the-rules)).
- A new audit action is a row, never a rebuild of `audit_log`: `INSERT INTO audit_actions (action, target_table, needs_target) VALUES (...)` ([ADR-0019](../../../docs/adr/0019-audit-actions-as-rows.md)).
- A new table must be added to `tests/unit/server/utils/db/retention-schema.test.ts`, which says how each table's personal data leaves (plan 15.1).
- No seed data with anything that looks like a real person.
- Name every `CHECK` that isn't a single-column enum (`CONSTRAINT <table>_<rule> CHECK (...)`), so the Drizzle schema can name it too.
- Migration numbers are taken in order across open PRs. If another open PR already holds the next number, take the one after it and say so in the PR, so the merged sequence has no clash.

## 3a. Describe it for Drizzle (ADR-0017)

New tables are described in `server/db/schema/<module>.ts`, one file per module. The SQL migration stays the source of truth; the schema follows it.

- Same table and column names, nullability, primary key, foreign keys and indexes.
- Every named `CHECK` in the SQL appears as a `check('<same name>', ...)` in the schema, and no others.
- Sealed columns are named `*_sealed` (ADR-0015).
- Never describe `safeguarding_items` in any schema (ADR-0009, safeguarding data rule).
- `tests/unit/server/db/schema-matches.test.ts` reads every file in `server/db/schema/` and checks columns, nullability, primary keys and named checks against the migrated database. If you add a table, add its name to the test's list of expected tables.

## 4. Test it

- Unit tests apply migrations in setup (`applyD1Migrations` with the Workers pool), so a broken migration fails CI.
- Add tests for constraints and for the retention job on any personal-data table.
- Apply locally: `bun run db:migrate:local` (`wrangler d1 migrations apply DB --local --config wrangler.jsonc`). `bun run dev` uses that same local database (NuxtHub's `hub:db` with the `d1` driver), and never applies migrations itself.

## 5. Ship it

- Regenerate binding types with `bunx wrangler types` if bindings changed.
- Staging migrations run with the build of `main` after merge (`scripts/d1-migrate.sh preview`). Live migrations run only with the founder's release to `live`; never apply them to live by hand.
- If the migration needs a decision record (new database, new storage pattern), add an ADR.
