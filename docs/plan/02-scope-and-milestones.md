# 02 Scope, capabilities and milestones

[Back to the index](00-index.md)

## 2.1 Capability map

Everything the platform will ever do, grouped by engine. Each capability names the milestone that builds it and the section that designs it. Anything not on this list is out of scope until a new decision adds it.

```mermaid
mindmap
  root((Kinmeet platform))
    Public site
      Pre-launch pages
      Role pages and applications
      Say hello
      Privacy notice and accessibility statement
      All-ages promise
      Group pages and meet listings
      Calendar feeds
      Report a concern
      Policies and published summaries
      Newsletter sign-up
    Forms engine
      Field library
      Versioned definitions
      Builder and publishing
      Review queues
      Receipts
      Hand-over to safeguarding
    Pages engine
      Stored pages
      Role pages
      Policies
    Identity and access
      Sign-in through Kinmeet mail now
      Own sign-in and identity provider later
      Roles and scopes
      Audit log
    Mail
      Inboxes, rules and spam filter
      Shared drives, calendar, booking, contacts, directory
      Replies
      Templates
      Lists and double opt-in
      Campaigns
      Suppression and logs
    Groups and meets
      Group lifecycle
      Meets
      Attendance and consent
      Incident log
    People
      Trustee records
      Volunteer pipeline
      DBS seen, date, outcome
      Training and tests
    Safeguarding
      Interim store
      Encrypted concern form
      Case records
      Recovery key
      Anonymised counts
    Vault
      Personal vault
      Shared collections
      Emergency access
    Money
      Ledger
      Bank feeds
      Expense claims
      Quarterly summaries
    Governance
      Surveys and votes
      Decision summaries
      Breach log
      Rights requests
    Discord bot API
      Account linking
      Role sync
      Meet announcements
    Operations
      Retention job
      Backups and restore
      Outbox and queues
      Runbooks
```

## 2.2 Milestones and gates

Milestones follow the phases of P1 (draft) and the team plan. Each opens on a real-world gate, not a date. Nothing is built before the milestone that needs it (DP6).

| Milestone | Name                                                 | Opens when                                                                                                         | Ends with (gate)                                                                                                                                |
| --------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| **M0**    | Groundwork and reset                                 | This plan is approved (D-01, D-02)                                                                                 | Repository conforms to the plan's structure and conventions; infrastructure checked; CI green; [M0 exit checklist](19-delivery-plan.md#m0-exit) |
| **M1**    | Pre-launch site and founding trustee round           | M0 done                                                                                                            | Every [M1 go-live condition](21-traceability-and-risks.md#213-go-live-conditions) met; founder's M1 review; first public form open              |
| **M2a**   | Identity, groups and meets (listings off)            | Founding trustees appointed and CIO application submitted (P1 gate)                                                | In-app sign-in live for trustees; group and meet records usable internally; bot API on staging                                                  |
| **M2b**   | Volunteers, training, attendance, consent, incidents | M2a done; area 2 and area 3 documents that M2b needs adopted; P3 rows for attendance, consent and incidents agreed | Volunteer pipeline and training usable; organisers can be recruited                                                                             |
| **M2c**   | Safeguarding records, concern form, vault, backups   | M2b in progress; area 2 retention rules set                                                                        | Outside security review passed; interim store sunset done; restore tested                                                                       |
| **M3**    | After registration                                   | CIO registered and insured (F7)                                                                                    | Data moved to the CIO; money, lists and surveys live; public meet listings switched on                                                          |
| **M4**    | Later                                                | Each item's own decision                                                                                           | Welsh, donations and Gift Aid, Scotland and PVG, kit tracking                                                                                   |

```mermaid
flowchart LR
  M0[M0 Groundwork and reset] --> M1[M1 Pre-launch site]
  M1 -->|trustees appointed, CIO applied| M2a[M2a Identity, groups, meets]
  M2a --> M2b[M2b Volunteers, training, attendance]
  M2a --> M2c[M2c Safeguarding records, vault, backups]
  M2b --> G{Security review passed, area 2 adopted, insured, CIO registered}
  M2c --> G
  G --> M3[M3 After registration: money, lists, public meets]
  M3 --> M4[M4 Later: Welsh, donations, Scotland]
```

## 2.3 What each milestone delivers

### M0 Groundwork and reset

- Repository brought into line with this plan (keep, rework or remove each existing module; see [19-delivery-plan.md](19-delivery-plan.md) and D-02).
- Infrastructure confirmed: one `platform` Worker, Previews (behind Access), EU resources, Turnstile widgets, secrets. Old Workers retired (founder's step 6).
- Conventions in code: folder layout, ADRs, rules, hooks, CI pipeline, copy checks, no-third-party test, test harness and seed data.
- Workers plan and domain decided (D-03, D-04).

### M1 Pre-launch site and founding trustee round

- Public pages: home, role page (trustee published; other roles drafted), apply flow, say hello, privacy notice, accessibility statement, how we handle data, all-ages promise (hidden until SG-01 is adopted), 404.
- Forms engine phases A to C (engine, builder, clean-up) with say hello and the trustee application as stored forms.
- Admin: forms list, builder, publish (with the re-check), review queues, interim safeguarding reader, audit log, sends and "delete now".
- Mail phase D (once the domain exists): role mailboxes, routing, replies, suppression, receipts sent for real.
- Retention job, audit log, interim safeguarding store and hand-over.
- P4 role checks in admin before any second admin is added.

### M2a Identity, groups and meets

- The platform's own sign-in and identity provider (mail chunk 2, [08.5](08-mail-platform.md#85-migration-chunks)): managed accounts, own-email helpers, passkeys on `kinmeet.org.uk`, sessions, step-up.
- People and role assignments with group scope; suspension; leaving a role.
- Trustee records (from successful application to appointed trustee).
- Groups: "start a group" form, board approval, group pages (published after D-24's rule).
- Meets: create, publish, change, cancel; public listing and ICS feeds built but switched off until M3.
- Discord bot API v1 and event outbox, on staging with a test bot.
- Pages engine (stored pages and role pages).

### M2b Volunteers, training, attendance, consent and incidents

- Volunteer pipeline as an application form plus a review workflow: references, interview notes, code of conduct, DBS "seen, date, outcome", readiness.
- Self-declaration only once area 5's appropriate policy document exists.
- Training engine: courses, modules, tests, completion, renewal reminders, readiness for first meet.
- Attendance and consent; parent or carer details; incident log.

### M2c Safeguarding records, concern form, vault and backups

- Lead, deputy and recovery key pairs; browser encryption.
- Public "report a concern" form, encrypted in the browser.
- Case records, notes, referrals and anonymised counts.
- Migration of every interim item into browser encryption, then destruction of `SAFEGUARDING_KEY` and the table (sunset).
- `safeguarding@` address accepting only into the encrypted store (if D-07 allows).
- Password vault with shared collections and emergency access.
- Daily encrypted backups, monthly offsite copy, restore test.
- Outside security review of all of the above.

### M3 After registration

- Data transferred to the CIO; privacy notice names the CIO; ICO fee in the CIO's name.
- Money: ledger (receipts and payments), bank feeds, expense claims with receipt photos, quarterly summaries published.
- Lists and newsletters opened (if area 5 has decided).
- Surveys and open-meeting votes.
- Public meet listings and calendar feeds switched on.
- Annual anonymised safeguarding summary published.

### M4 Later

- Welsh translation (`cy`); donations and Gift Aid; Scotland and PVG; kit tracking.
- Moving 13 to 15 year olds to attend alone (SG1 option C) needs its own decision; the platform side is a change to the attendance rules only.

## 2.4 Out of scope (until a new decision)

| Item                                                                     | Why                                                                                                                                                                     |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public accounts for attendees, parents or members                        | Keeps the public site account-free and the Children's Code simple; SG2 keeps the community on Discord                                                                   |
| Ticketing, payments for meets, paid events                               | F1                                                                                                                                                                      |
| Analytics, heatmaps, A/B tests, error trackers that send data elsewhere  | Firm rule 1                                                                                                                                                             |
| Embedded maps, videos or social widgets                                  | Firm rule 1; maps can be plain links the reader chooses to follow                                                                                                       |
| The mail fork's open tracking, remote images, Spamhaus lookups           | Firm rule 1 and the founder's scope; calendar, booking, drive, contacts, directory, AI and MCP tools, calls, push and JMAP are now in scope (08, D-09 revisited 15 Dec) |
| Chat or messaging between members                                        | Discord is the community space                                                                                                                                          |
| Sign in with Discord, Google or any outside identity provider for people | Firm rule 1; bot linking uses a one-time code instead                                                                                                                   |
| Storing Discord message content or moderation actions                    | Bot API requirements; D-20                                                                                                                                              |
| Native mobile apps                                                       | The site is responsive and works on phones                                                                                                                              |
| Hosting the Discord bot                                                  | The founder's own project; only its API is in scope                                                                                                                     |
