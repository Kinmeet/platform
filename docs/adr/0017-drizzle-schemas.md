# ADR-0017: Where Drizzle schemas live, and how they stay true

- **Status:** Proposed
- **Date:** 15 December 2026
- **Author:** Sami Virtanen (Identity Engineer)
- **Reviewers:** Theo Marsh (Tech Lead), Nadia Haddad (Security, for the safeguarding exclusion)
- **Related:** ADR-0009 (adopt NuxtHub), the founder's decision of 15 December 2026 (keep NuxtHub; new tables and new server code use Drizzle through `hub:db`; existing raw SQL moves only when its module is next substantially changed), #230, M0 audit INF-04

## Context

ADR-0009 adopted NuxtHub and Drizzle, but phase 2 (the schema) was never written. Every query is still a raw, bound `env.DB.prepare` (INF-04). The founder has now confirmed the direction: new tables and new server code use Drizzle schemas through `hub:db`, and existing code moves over only when its module next changes substantially. The identity tables (#230) are the first new tables, so they set the pattern.

NuxtHub 0.10 loads every file matching `server/db/schema/*.ts` (or `server/db/schema.ts`) into the `hub:db` schema. Wrangler stays the only migration runner (ADR-0009), and `safeguarding_items` stays out of Drizzle.

## Decision

- **One schema file per module** in `server/db/schema/`, named for the module (`identity.ts`, later `mail.ts`, `forms.ts` …). NuxtHub picks them up without configuration. A table that isn't described yet keeps its raw queries.
- **The migration is the source of truth.** Tables are still created by reviewed SQL in `migrations/db/`, with `STRICT`, `CHECK` constraints and comments, written by hand or drafted with `drizzle-kit generate` and then edited. The schema file describes what the migration creates: the same column names, nullability, primary keys and the main checks.
- **A test keeps them in step.** `tests/unit/server/db/schema-matches.test.ts` compares every described table with `PRAGMA table_info` on the migrated test database, and checks that `safeguarding_items` is in no schema. A schema that drifts from its migration fails CI.
- **Module code takes a database, not a global.** Functions take a Drizzle client (for identity, an `IdentityStore` with the client and keys). Routes build it from `hub:db` or the `DB` binding; tests build it with `drizzle(env.DB, { schema })` in the Workers pool, where the `hub:db` virtual module doesn't exist.
- **Raw SQL where Drizzle can't say it.** Recursive queries (group nesting) use Drizzle's `sql` template, which still binds every value. Building SQL from strings stays forbidden.
- **Sealed columns** (ADR-0015) are plain `text` in the schema, named `*_sealed`, and are only ever written by `seal()` and read by `open()`. The migration's `CHECK` refuses anything that isn't sealed.

## Options considered

| Option                                                            | For                                                                         | Against                                                                                                                        |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Schema per module, SQL migrations stay the source (chosen)        | Fits NuxtHub's discovery; reviewed SQL with checks and comments; one runner | Two descriptions of each table, kept together by a test                                                                        |
| One `server/db/schema.ts` for everything                          | One file                                                                    | Grows with every module ported from mail; every stream edits the same file                                                     |
| Generate migrations from the schema only (`drizzle-kit generate`) | One description                                                             | Loses hand-written checks, triggers and comments; generated SQL still needs the same review; ADR-0009 keeps Wrangler as runner |

## Consequences

- New tables come with a schema file and a row in the schema test; reviewers check the two together.
- The ADR-0009 phase 2 backfill (describing old tables) happens module by module, as the founder decided, not in one go.
- `drizzle-kit push`, `migrate` and `drop` stay refused by the hooks against anything but local databases.

## Sources

Checked on 15 December 2026:

- `@nuxthub/core` 0.10.15, `dist/module.mjs`: schema discovery from `server/db/schema.ts`, `server/db/schema.<dialect>.ts` and `server/db/schema/*.ts`.
- Drizzle ORM 0.45 documentation: SQLite column types, `check()`, `getTableConfig`, the D1 driver.
