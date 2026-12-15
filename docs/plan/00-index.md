# Kinmeet platform plan

> **This repository copy is the source of truth from now on.** It was copied from the founder's approved plan on 15 December 2026 (#202), as [change control](#change-control) says. Change it only by pull request, in the same pull request as the code it affects. The M0 audit reports are in [m0-audit/](m0-audit/00-summary.md).

**Status:** living plan. Written 31 October 2026; the founder said it "feels about right" on 15 December 2026, and implementation resumed that day. Updated on 15 December 2026 for that day's work and the founder's answers: sign-in through Kinmeet mail (05), the new forms engine (07), Kinmeet mail as a short-term bridge moving into the platform in chunks (08), encryption by default in two tiers (22), and the account model (05). The review that led to this update is in [review-2026-12-15.md](review-2026-12-15.md).

## Purpose

One complete plan for the whole Kinmeet platform, written before any further implementation, as the founder asked on 31 October 2026. It covers the public website, admin, the generic forms and application builder, mail (Kinmeet mail as a short-term bridge, then moved into the platform in chunks), safeguarding records, identity and access, the data model, the Discord bot API, money, the password vault, infrastructure on Cloudflare with Nuxt and NuxtHub, deploys, testing, security, privacy and operations.

Existing work (code, ADRs, reviews, P documents, the admin design canvas) was used as input, not as binding. Decisions the founder has made are followed; anything undecided is an open decision with a recommendation in [20](20-open-decisions.md).

## How to read it

- Start with [01](01-context-and-principles.md) (rules and decisions) and [02](02-scope-and-milestones.md) (what gets built when).
- [20](20-open-decisions.md) lists what the founder needs to decide. **D-01, D-02 and D-03 are needed first.**
- Sections 03 to 18 are the design; 19 is the delivery plan; 21 ties decisions, go-live conditions and risks together.
- Diagrams are Mermaid; code blocks are pseudocode to show shape, not finished code.

## Files

| #   | File                                                                          | What it covers                                                                                                 |
| --- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 00  | This index                                                                    | Purpose, how to read, change control                                                                           |
| 01  | [Context and principles](01-context-and-principles.md)                        | Kinmeet, audiences, firm rules, design principles, fixed decisions, terms                                      |
| 02  | [Scope and milestones](02-scope-and-milestones.md)                            | Capability map, milestones M0 to M4 and their gates, out of scope                                              |
| 03  | [Architecture](03-architecture.md)                                            | One Worker, stack, request pipeline, routes, background work, repo layout, bindings                            |
| 04  | [Data model](04-data-model.md)                                                | Conventions, databases, ERD, schemas, retention registry, migrations                                           |
| 05  | [Identity and access](05-identity-and-access.md)                              | Access, passkeys, sessions, invitations, roles and permissions, suspension                                     |
| 06  | [Public website](06-public-website.md)                                        | Site map, pages, design, accessibility, no-JS, languages, indexing                                             |
| 07  | [Forms engine](07-forms-engine.md)                                            | Definitions, purposes, builder, publish checks, submission, review queue, sinks, rounds                        |
| 08  | [Mail and workplace tools](08-mail-platform.md)                               | The bridge, what the fork has, how it's ported and redesigned, addresses, migration chunks                     |
| 09  | [Safeguarding](09-safeguarding.md)                                            | Routes, interim store and sunset, browser-encrypted records, board view                                        |
| 10  | [Groups, meets, volunteers, training](10-groups-meets-volunteers-training.md) | Group lifecycle, meets, attendance, consent, incidents, safer recruitment, training                            |
| 11  | [Money and governance](11-money-and-governance.md)                            | Ledger, bank feeds, expenses, board decisions, surveys, breach and rights logs                                 |
| 12  | [Password vault](12-password-vault.md)                                        | Key model, tables, behaviour                                                                                   |
| 13  | [Discord bot API](13-discord-bot-api.md)                                      | Linking, endpoints, events, signing                                                                            |
| 14  | [Security](14-security.md)                                                    | Threats, controls, headers, encryption levels, supply chain, secrets                                           |
| 15  | [Privacy and retention](15-privacy-and-retention.md)                          | Purposes, retention table, deletion job, rights, children, controller                                          |
| 16  | [Infrastructure and deploys](16-infrastructure-and-deploys.md)                | Environments, pipeline, resources, cost, domain cutover                                                        |
| 17  | [Testing and quality](17-testing-and-quality.md)                              | Test layers, rules as tests, gates                                                                             |
| 18  | [Operations and continuity](18-operations-and-continuity.md)                  | Jobs, backups, runbooks, continuity, break-glass                                                               |
| 19  | [Delivery plan](19-delivery-plan.md)                                          | Treatment of existing work, epics, M0 exit, sequence, team model                                               |
| 20  | [Open decisions](20-open-decisions.md)                                        | Every undecided question with a recommendation                                                                 |
| 21  | [Traceability and risks](21-traceability-and-risks.md)                        | Decision trace, go-live conditions, risk register                                                              |
| 22  | [Encryption by default](22-encryption-by-default.md)                          | Standard tier (all personal data, encrypted in the Worker) and sealed tier (safeguarding, vault), post-quantum |

## Overview

```mermaid
flowchart LR
  subgraph Public
    PUB[Public site and forms]
  end
  subgraph Volunteers
    POR[Portal]
  end
  subgraph Central
    ADM[Admin]
    SGA[Safeguarding]
  end
  BOT[Discord bot]
  PUB --> W[One Worker: platform]
  POR --> W
  ADM --> W
  SGA --> W
  BOT <--> W
  W --> DB[(D1: DB, SG_DB, VAULT_DB)]
  W --> R2[(R2)]
  W --> KV[(KV)]
  W --> Q[Queues]
  W --> MAIL[Email Routing and Sending]
```

## Change control

- Once approved, this folder is the source of truth for the platform's design. It is copied into the repository as `docs/plan/` so code and plan change together.
- A change that alters a founder decision needs a new decision, logged in [01](01-context-and-principles.md) and [20](20-open-decisions.md).
- When a P document or area document is adopted, the affected sections are checked and updated in the same week.
- ADRs record engineering choices within the plan; an ADR that conflicts with the plan is not merged until the plan is changed.

## Sources used

Project memory and decisions log; the P1 to P11 drafts; SG-01 to SG-03 drafts; the admin areas design and canvas decisions; ADR-0001 to ADR-0010 and `docs/` in `Kinmeet/platform`; the services map and web forms map; go-live conditions; the bot API requirements; reviews by the security and privacy reviewers; Cloudflare documentation for pricing and limits (links in [20](20-open-decisions.md)).
