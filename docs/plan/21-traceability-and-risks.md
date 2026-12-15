# 21 Traceability, go-live conditions and risks

[Back to the index](00-index.md)

## 21.1 Decisions to plan sections

| Decision                                 | Where the plan applies it                                                     |
| ---------------------------------------- | ----------------------------------------------------------------------------- |
| F1 scope                                 | 2.4 out of scope; 10.2 meet checks                                            |
| F2 CIO, F7 no meets before registration  | 2.2 gates; 6.2 switched-off pages; 15.7 controller                            |
| F3 trustees, F4 reserved matters         | 5.4 roles; 10.1 group approval; 10.5 organiser approval; 11.2 board decisions |
| F5 openness                              | 11.1 summaries; 11.2 public decision summaries; 9.5 counts                    |
| F6 trustee names                         | 1.2 rule 3; no page shows names                                               |
| F8 trustee applications on the site      | 7 forms engine; 7.8 rounds                                                    |
| SG1 attendance                           | 10.3                                                                          |
| SG2 Discord 13+                          | 13.1 no ages sent                                                             |
| SG3 roles                                | 5.4; 10.1 group needs a contact                                               |
| SG4 safer recruitment and DBS            | 10.5; 4.10 `dbs_checks`                                                       |
| SG5 training                             | 10.6                                                                          |
| SG6 central reporting, encryption        | 9; 7.6 hand-over; 8.2 `safeguarding@`                                         |
| SG7 independent trustee                  | 9.5 board and independent trustee; 18.6                                       |
| Interim lead and store                   | 9.3, 9.4                                                                      |
| S1 Nuxt on Cloudflare                    | 3, 16                                                                         |
| S2, S3 mail                              | 8                                                                             |
| S4 encrypted case records                | 9.5                                                                           |
| S5 Turnstile                             | 7.4; 14.7                                                                     |
| S6 bookkeeping                           | 11.1                                                                          |
| S7 vault                                 | 12                                                                            |
| S8 training                              | 10.6                                                                          |
| S9 coding in the open                    | 18.4; D-30                                                                    |
| 28 Oct generic platform                  | DP1; 7; 8                                                                     |
| 27 Oct one Worker, NuxtHub               | 3; 16                                                                         |
| 25 Oct Bun, account limit, bot untouched | 1.4; 13; 16                                                                   |

## 21.2 Section coverage check

Every capability in 2.1 has a section and a milestone: public site (6), forms (7), pages (4.7, 6), identity (5), mail (8), groups and meets (10), people (10), safeguarding (9), vault (12), money and governance (11), bot API (13), operations (18). Cross-cutting: data model (4), security (14), privacy (15), infrastructure (16), testing (17), delivery (19).

## 21.3 Go-live conditions

Every condition must be met before the first public form opens on live (M1). Conditions 1 to 9 carry over from the existing list (`platform/go-live-conditions.md`); 10 onwards come from this plan.

| #   | Condition                                                                                                                                            | Plan section | Status at reset                           |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ----------------------------------------- |
| 1   | Hand-over moves any submission out of general view into safeguarding                                                                                 | 7.6, 9.4     | Built, to verify in M0                    |
| 2   | SG-03 inbox note (what to do on a disclosure) adopted or interim note in place                                                                       | 9.3          | Drafted in SG-03 s4, awaiting the founder |
| 3   | Under-13s handling settled by area 5 (interim: no age asked)                                                                                         | 15.6, D-11   | Open                                      |
| 4   | Without real mail, receipts answer `not_requested` and store nothing                                                                                 | 7.4, 8.5     | Open                                      |
| 5   | Round closing date set (now a `rounds` row)                                                                                                          | 7.8, D-12    | Open                                      |
| 6   | Agents' live access reduced (D-39 recommends no live D1 at all); the founder sets `SAFEGUARDING_KEY`; write routes verified refused                  | 5.6, 14.6    | Open                                      |
| 7   | Say hello page explains disclosures go to the safeguarding lead and links the privacy notice                                                         | 6.3          | Met 28 Oct                                |
| 8   | Hooks refuse remote export, execute and query on live D1                                                                                             | 14.5         | Approved, to confirm merged               |
| 9   | Manual staging check with the real Turnstile                                                                                                         | 17           | Open                                      |
| 10  | P4 role checks in code before a second admin is added                                                                                                | 5.4          | Open                                      |
| 11  | Privacy notice and accessibility statement published with their gaps answered (controller naming D-16, contact address D-04)                         | 6.3, 15.7    | Open                                      |
| 12  | Retention registry covers every personal-data table; job run and checked on staging                                                                  | 4.12, 15.3   | Open                                      |
| 13  | Breach log and rights-request log usable                                                                                                             | 11.4         | Open                                      |
| 14  | Internal security checklist (14.9) and accessibility pass recorded                                                                                   | 14.9, 6.5    | Open                                      |
| 15  | Time Travel period stated correctly in the privacy notice (30 days, now that the account is on Paid)                                                 | 15.4         | Open                                      |
| 16  | Standard-tier encryption in place for form answers and checked in the internal review (D-43)                                                         | 22           | Open                                      |
| 17  | Old `platform-live` and `platform-staging` Workers retired; `workers.dev` off for `platform`                                                         | 16           | Open                                      |
| 18  | Kinmeet mail bridge checked: forwarding, open tracking, AI assistant and Spamhaus lookups off; unknown addresses rejected rather than dropped (#171) | 08.1         | Open                                      |

## 21.4 Risk register

| #   | Risk                                                                                             | Likelihood | Impact    | Mitigation                                                                                                                     | Owner             |
| --- | ------------------------------------------------------------------------------------------------ | ---------- | --------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------- |
| R1  | Single technical maintainer (founder) unavailable                                                | High       | High      | Plan in files, runbooks, sealed record, second maintainer (D-31), small scope per milestone                                    | Board             |
| R2  | A disclosure is read by someone who should not see it                                            | Medium     | Very high | Hand-over, audit-before-open, interim encryption, M2c browser encryption, minimal readers                                      | Safeguarding lead |
| R3  | Organiser or young person identified from our data                                               | Medium     | Very high | Firm rule 3, minimal data, no names in logs or PRs, sealed fields                                                              | Privacy lead      |
| R4  | Malicious or mistaken code on live reads data                                                    | Low        | High      | Reviews, security labels, protected `live`, founder's accepted build-token risk recorded, M2c removes server access to records | Founder           |
| R5  | Scope creep from "generic" ambitions delays launch                                               | High       | Medium    | DP6: build only what a milestone needs; capability map is the limit                                                            | Delivery          |
| R6  | Crypto mistake in M2c or vault                                                                   | Medium     | Very high | Standard primitives only, known-answer tests, outside review before real data                                                  | Security reviewer |
| R7  | Cloudflare pricing or product changes                                                            | Low        | Medium    | Check docs at each milestone; data export and backups keep us portable                                                         | Developer         |
| R8  | Spam or abuse during a round                                                                     | Medium     | Low       | Turnstile, rate limits, pause switch                                                                                           | Secretary         |
| R9  | Data kept longer than promised                                                                   | Medium     | Medium    | `delete_after` on insert, registry test, health screen                                                                         | Privacy lead      |
| R10 | Plan and adopted documents drift apart                                                           | Medium     | Medium    | Change control in 00, traceability table, revisit at each adoption                                                             | Delivery          |
| R11 | Mail deliverability poor (new domain)                                                            | Medium     | Low       | SPF, DKIM, DMARC, low volume, no tracking, plain text                                                                          | Developer         |
| R12 | Interim store outlives its sunset                                                                | Medium     | High      | M2c gate; if M2c slips past the first meet, the decision returns to the founder                                                | Founder           |
| R13 | Kinmeet mail is a single point of failure and trust for admin sign-in while the bridge is in use | Medium     | High      | Chunk 5 moves sign-in into the platform; until then, mail admin limited to the founder, break-glass in the sealed record       | Founder           |
| R14 | Bridge becomes permanent (two systems, two sets of tools, plain-text mail)                       | Medium     | High      | Migration chunks with an order (D-45); parity list kept; `safeguarding@` moved first                                           | Delivery          |
| R15 | Master key lost or leaked                                                                        | Low        | High      | Offline copy in the sealed record (D-48), versioned keys with rotation, restore tests include the key                          | Founder           |
| R17 | AGPL obligations missed (licence file, notices, source offer to users)                           | Low        | Medium    | Platform relicensed AGPL-3.0 with a LICENSE and notice before the first ported file; a link to the source in the site footer   | Delivery          |
| R16 | Post-quantum library or implementation mistake (sealed tier)                                     | Low        | Very high | Hybrid with classical algorithms, known-answer tests, outside review before real data                                          | Security reviewer |
