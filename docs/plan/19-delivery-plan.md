# 19 Delivery plan

[Back to the index](00-index.md)

_Update, 15 December 2026: implementation resumed. Already done that day: sign-in through Kinmeet mail (ADR-0012), forms engine phases 1 to 3 (ADR-0011), Nuxt UI (ADR-0013), domains and Previews (ADR-0014), release to live, Kinmeet mail bridge live, reviewer bot. New epics, in recommended order:_

1. _Forms phase 4: say hello and role applications on the new engine at the same addresses, then remove the ADR-0010 engine; review queue and export._
2. _Housekeeping: retire the old Workers, switch off `workers.dev`, decide D-14 (indexing)._
3. _Standard-tier encryption (22) and forms phase 5 (answers encrypted), before public forms open (D-43)._
4. _Licence decision for the mail fork (D-49), then mail chunk 2: identity and people (OIDC provider, accounts, groups, directory, passkeys on `kinmeet.org.uk`, own-email sign-in)._
5. _Mail chunks 3 to 6 ([08.5](08-mail-platform.md#85-migration-chunks)): sending, inboxes (`safeguarding@` once M2c keys exist), files, calendar, booking and contacts, then retire the bridge._

_M2a, M2b and M2c below still apply. The M0 table in 19.1 is mostly overtaken by the work above._

No implementation starts until the founder approves this plan (D-01, D-02). Work is broken into epics per milestone; each epic becomes GitHub issues with acceptance criteria taken from the named section.

## 19.1 Existing work under the reset (D-02)

Recommended: keep the repository, the Cloudflare resources and the merged work that already matches this plan; audit everything else against it in M0. Nothing is deleted without a reviewed PR.

| Existing piece                                          | Plan section | Proposed treatment                                                 |
| ------------------------------------------------------- | ------------ | ------------------------------------------------------------------ |
| One `platform` Worker, Workers Builds, Previews, Access | 16           | Keep                                                               |
| Worker entry with body-size guard (ADR-0008)            | 3, 14        | Keep                                                               |
| Nonce CSP and headers (ADR-0004)                        | 14.3         | Keep, extend header set                                            |
| Access JWT middleware                                   | 5            | Keep; add role mapping before a second admin                       |
| NuxtHub, Drizzle, migrations 0001 to 0008               | 4            | Keep; add conventions check (STRICT, `purpose`, `delete_after`)    |
| Forms engine phase A and purposes registry              | 7            | Keep; add saved drafts, rounds, approvals table                    |
| Builder phase B (partial)                               | 7.3          | Rework to the publish checks in 7.3                                |
| `hello_messages`, `applications` tables                 | 4.6          | Remove after phase C reconciliation                                |
| Interim safeguarding store and hand-over                | 9.4          | Keep; check HMAC ids and triggers                                  |
| Retention job                                           | 15.3         | Keep; move to the registry model                                   |
| Email log (HMAC)                                        | 8.5          | Keep                                                               |
| `APPLY_ROUND_CLOSES_AT` variable                        | 7.8          | Replace with `rounds`                                              |
| `kinmeet-preview` D1 and R2, old Workers                | 16.1         | Retire                                                             |
| Admin design canvas and decisions 1 to 16               | 5, 7, 8, 9   | Use as the admin design source                                     |
| Open PRs and issues                                     | —            | Re-triage against this plan; close what no longer fits with a note |

## 19.2 Epics

### M0 Groundwork and reset

| Epic                        | Contents                                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------- |
| M0-1 Conformance audit      | Module-by-module check against this plan; issues for gaps                                   |
| M0-2 Conventions            | Folder layout (section 3), ADR index updated to point at this plan, rules and hooks         |
| M0-3 Infrastructure tidy    | Retire preview resources and old Workers, check Access apps, secrets inventory matches 14.6 |
| M0-4 CI completeness        | All rule tests from 17.2 present (route scanner, registry test, copy check, fixture lint)   |
| M0-5 Seed and staging reset | Seed script; staging reset runbook                                                          |

<a id="m0-exit"></a>
**M0 exit checklist**

- [ ] Founder has approved this plan and decided D-01, D-02, D-03.
- [ ] Every module is marked keep, rework or remove, with issues filed.
- [ ] CI runs every test in 17.2 and is green on `main`.
- [ ] Resource inventory matches 16.4; retired resources removed.
- [ ] Secrets inventory matches 14.6 for staging and live.
- [ ] Runbooks for release, restore and rotate exist.

### M1 Pre-launch site and founding trustee round

| Epic                      | Contents                                                                                        | Sections     |
| ------------------------- | ----------------------------------------------------------------------------------------------- | ------------ |
| M1-1 Public pages         | Home, about, roles, privacy, how we handle data, accessibility, all-ages promise (hidden)       | 6            |
| M1-2 Forms engine finish  | Builder, publish checks, approvals, rounds, review queue actions, phase C clean-up              | 7            |
| M1-3 Safeguarding interim | Store checks, reader screen, hand-over in queues, interim note page                             | 9.3, 9.4     |
| M1-4 Admin roles          | P4 permission strings and `admin_roles` before a second admin                                   | 5.4          |
| M1-5 Mail                 | Domain, routing, mailboxes, replies, templates, receipts, suppression; newsletters built closed | 8            |
| M1-6 Privacy and ops      | Retention registry, breach log, rights requests, health screen, weekly export                   | 11.4, 15, 18 |
| M1-7 Go-live review       | Conditions in 21.3, internal security checklist, accessibility pass, founder review             | 14.9, 21     |

### M2a, M2b, M2c

| Epic                                 | Contents                                                          | Sections        |
| ------------------------------------ | ----------------------------------------------------------------- | --------------- |
| M2a-1 Accounts                       | Invitations, passkeys, email links, sessions, step-up, suspension | 5               |
| M2a-2 Pages engine                   | Stored pages, role pages, policies                                | 4.7, 6          |
| M2a-3 Groups and meets               | Group lifecycle, meets, portal, ICS (off)                         | 10.1, 10.2      |
| M2a-4 Board decisions                | Decisions table and links                                         | 11.2            |
| M2a-5 Bot API                        | Linking, endpoints, events, signing                               | 13              |
| M2a-6 Trustee records                | From application outcome to appointed                             | 4.10            |
| M2b-1 Volunteers                     | Pipeline, references, DBS seen                                    | 10.5            |
| M2b-2 Training                       | Courses, tests, readiness, reminders                              | 10.6            |
| M2b-3 Attendance, consent, incidents | With sinks and new field types                                    | 10.3, 10.4, 7.7 |
| M2c-1 Safeguarding keys and records  | Key holders, concern form, cases, counts                          | 9.5             |
| M2c-2 Sunset                         | Migration of interim items                                        | 9.4             |
| M2c-3 Vault                          | Section 12                                                        | 12              |
| M2c-4 Backups                        | Job, offsite, restore test                                        | 18.2            |
| M2c-5 Outside review                 | Fix findings before real data                                     | 14.9            |

### M3 and M4

M3-1 CIO transfer (privacy notice, controller, ICO), M3-2 money, M3-3 lists open, M3-4 surveys and votes, M3-5 public meets on, M3-6 annual safeguarding summary. M4 items each get their own small plan when decided.

## 19.3 Sequence

```mermaid
gantt
  dateFormat  YYYY-MM-DD
  title Indicative order (gates, not dates, control the start of each milestone)
  section M0
  Conformance audit and CI         :m0a, 2026-11-02, 10d
  Infrastructure tidy              :m0b, after m0a, 4d
  section M1
  Forms engine finish              :m1a, after m0b, 15d
  Public pages                     :m1b, after m0b, 10d
  Admin roles and interim store    :m1c, after m1b, 7d
  Mail (needs domain)              :m1d, after m1a, 15d
  Go-live review                   :m1e, after m1d, 5d
  section M2
  Accounts, pages, groups, bot     :m2a, after m1e, 30d
  Volunteers, training, attendance :m2b, after m2a, 30d
  Safeguarding records, vault      :m2c, after m2a, 40d
  Outside review                   :m2r, after m2c, 15d
```

Dates are illustrative only; each milestone starts on its gate in section 2.2.

## 19.4 Team model

The implementation team model (agent personas and threads from 25 Oct, or a smaller team) is an open decision (D-33). Recommended: a smaller team of four roles (lead engineer, reviewer, security and privacy reviewer, delivery) working from this plan's issues, because the plan now carries the cross-team context that the larger team spent effort coordinating.
