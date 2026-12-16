# ADR-0019: Audit actions as rows, checked by a trigger

- **Status:** Proposed
- **Date:** 16 December 2026
- **Author:** Ade Bankole (Backend Engineer)
- **Reviewers:** Nadia Haddad (Security Reviewer), Ezra Quinn (Privacy and Safeguarding Reviewer), Theo Marsh (Tech Lead)
- **Related:** #228 (M0 audit item SRV-14), P4, P5, plan 15.1, ADR-0017

## Context

The audit log (`audit_log`) is append-only: triggers refuse every update and every delete before an entry's date. Which actions may be logged, and which table each names, lived in a `CHECK` on the table. SQLite can't change a `CHECK`, so each new action meant copying the whole log into a new table, dropping the old one and renaming. By December 2026 that had happened in three migrations (0008, 0012, 0013), with three more open at once (identity 0021 to 0023). Each rebuild:

- briefly drops the append-only triggers and recreates them, so a mistake there would silently loosen the log;
- must restate every earlier action, and one open rebuild had left out four (spotted before merge);
- conflicts with every other open rebuild, whichever merges second.

## Decision

The rules live in a table, `audit_actions`: one row per action and target table, with whether an entry must name a row (`needs_target`). A `BEFORE INSERT` trigger on `audit_log` refuses any entry that matches no row, with `audit_action_unknown`. Triggers keep `audit_actions` append-only too. Migration 0024 is the last rebuild of the log: same columns, same rows, same indexes and append-only triggers, with only length checks left on `action` and `target_table`.

A new action is now one line in a migration: `INSERT INTO audit_actions (action, target_table, needs_target) VALUES (...)`. Two tests guard this. One fails if the migrated schema has action rules in the table's `CHECK` again; it only sees migrations numbered after 0024, because it applies them in order. The other fails if any migration file other than the rebuilds before 0024 rebuilds `audit_log`, whatever its number, since Wrangler applies every unapplied file and an older-numbered rebuild merged later would run after 0024.

## Options considered

| Option                                          | For                                                                           | Against                                                                                                         |
| ----------------------------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Rules in `audit_actions`, checked by a trigger  | New actions need no rebuild; the rules are data a reviewer reads in one place | A trigger, not a `CHECK`: a later migration could drop it. The schema test and review guard that                |
| Foreign key from `audit_log` to `audit_actions` | Declarative                                                                   | Can't express "a list view names no row" without a generated column on the log                                  |
| Keep the `CHECK`, rebuild per action            | No new mechanism                                                              | The problems above, every time                                                                                  |
| No database rule, check actions only in code    | Simplest                                                                      | The database would accept anything any code path writes, including a typo; P5 asks the log to be hard to misuse |

## Consequences

- Adding an audit action is a one-line migration, and parallel work no longer conflicts over the log.
- The append-only triggers are recreated one last time here; after this, no migration needs to touch them.
- An entry with an unknown action fails with `audit_action_unknown` rather than `CHECK constraint failed`. Code that writes entries is unchanged.
- `audit_actions` holds no personal data. It is described for Drizzle in `server/db/schema/audit.ts`.

## Sources

- SQLite: [CREATE TRIGGER](https://www.sqlite.org/lang_createtrigger.html), [ALTER TABLE limits](https://www.sqlite.org/lang_altertable.html), checked 16 December 2026.
