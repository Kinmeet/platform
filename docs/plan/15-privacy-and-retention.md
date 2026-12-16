# 15 Privacy and retention

[Back to the index](00-index.md)

## 15.1 How privacy is built in

```mermaid
flowchart LR
  P3[P3 data map rows] --> PUR[purposes.ts in code]
  PUR --> FORMS[Forms can only use allowed fields]
  PUR --> RET[delete_after set on insert]
  PUR --> READ[Readers limit who can see]
  PUR --> PAGE[How we handle data page generated]
  RET --> JOB[Daily retention job 03:17 UTC]
  JOB --> AUD[Audit: counts deleted per table]
```

A test fails if a purpose in code has no P3 row reference, if a table with personal data is missing `purpose` and `delete_after`, or if the "how we handle data" page differs from `purposes.ts`.

## 15.2 Retention (from P3 draft)

| Data                                 | Keep for                                                                               | Base                  |
| ------------------------------------ | -------------------------------------------------------------------------------------- | --------------------- |
| Say hello messages                   | 12 months after the last reply                                                         | `replied`             |
| Trustee applications                 | 6 months after the decision; backstop from round close (D-12)                          | `outcome_told`        |
| Volunteer applications (other roles) | 6 months after the decision; backstop from round close (the founder, 16 December 2026) | `outcome_told`        |
| Trustee records                      | While serving, then 6 years                                                            | stepped down          |
| Accounts (managed and own-email)     | Closed 30 days after leaving                                                           | `closed_at`           |
| Volunteer records, references        | 6 years after leaving                                                                  | left                  |
| DBS                                  | Seen, date, outcome only; with the volunteer record                                    |                       |
| Training records                     | While in a role, then 6 years                                                          |                       |
| Safeguarding concern records         | Until the young person is 25 or 10 years, whichever is longer (area 2 to confirm)      | case close            |
| Incidents                            | 3 years, or until an injured child is 21                                               |                       |
| Attendance                           | 30 days after the meet unless linked to an incident                                    | meet date             |
| Consent                              | While attending, then 3 months                                                         | last attendance       |
| Mailing list                         | Until unsubscribe, then HMAC suppression only                                          |                       |
| Email log                            | 30 days, HMAC only                                                                     | sent                  |
| Expenses, ledger, bank transactions  | 6 years                                                                                | end of financial year |
| Audit log                            | D-13 (recommended: general 2 years, safeguarding, money and people 6 years)            |                       |
| Mailbox threads                      | By mailbox purpose (say hello rule for `hello@`)                                       | last activity         |
| Vault                                | While in use                                                                           |                       |
| Discord links                        | Removed on leaving                                                                     |                       |

Not stored at all: IP addresses, user agents, analytics, DBS certificate copies, Turnstile tokens. Raw email messages are kept encrypted for 30 days only, then deleted (D-52).

## 15.3 The retention job

```ts
// server/tasks/retention/run.ts (pseudocode), cron 17 3 * * *
for (const entry of registry) {
  const ids = await db.select('id').from(entry.table).where(lt('delete_after', now)).limit(500)
  if (entry.files) await deleteR2For(entry.table, ids)
  await db.batch([
    deleteRows(entry, ids),
    audit('retention.delete', entry.table, { count: ids.length }),
  ])
}
await deleteExpiredKvMarkers() // KV TTL covers most
await reportHealth('retention', summary)
```

Runs in batches to stay inside Worker limits; repeats within the run until nothing is due. A failure alerts the health screen and the developer digest.

## 15.4 Backups, Time Travel and deletion

- D1 Time Travel keeps 30 days (Paid) of point-in-time history; deleted data can remain there for up to 30 days. The privacy notice says so.
- Encrypted backups (section 18) are kept 90 days; deletions take effect in backups within 90 days. Restores replay the retention job before use.

## 15.5 People's rights

Handled through `privacy@` and the rights requests log (section 11.4): access, erasure, rectification, objection. Erasure deletes everywhere except where a legal obligation or safeguarding need applies; the reason is recorded. One calendar month to respond.

## 15.6 Children

- No ages asked on general forms; forms that need age use an age band, never date of birth.
- Under-13s: how the say hello form and mailing list treat them is area 5's decision (D-11). Interim: no age asked; messages handled like any other.
- Public pages are written to the Children's Code standard: high privacy by default, no nudges, no profiling.

## 15.7 Controller and processors

- Before the CIO exists, the founder is the controller (D-16 asks how the privacy notice names this: recommended "the founder of Kinmeet, acting as the controller until the charity is registered", with `privacy@` as contact). ICO fee paid by the controller (£52 charity rate once the CIO exists; tier 1 before).
- Processors: Cloudflare (hosting, email, Turnstile, Access), GitHub (code only, no personal data), the bank feed provider (M3). Separate controllers: DBS umbrella body, Discord.
- Data stays in the EU where Cloudflare offers a jurisdiction (D1, R2 `eu`); Workers run globally (noted in the privacy notice).

## 15.8 Documents this needs (area 5, area 9)

P3 data map, P9 privacy notice, DPIA for the platform (with Children's Code), appropriate policy document (special category and criminal-record data), retention schedule, breach procedure (P8). These are area 5 and 9 documents; the platform implements whatever is adopted.
