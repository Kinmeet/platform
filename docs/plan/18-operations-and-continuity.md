# 18 Operations and continuity

[Back to the index](00-index.md)

From P7 (draft). Written for a volunteer team with one technical person, so every routine task is a short runbook in `docs/runbooks/`.

## 18.1 Scheduled jobs

| Cron (UTC)         | Job                                                                                               | Milestone                                   |
| ------------------ | ------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| every 5 min        | Outbox sweep (re-queue items not sent)                                                            | M1                                          |
| 02:10 daily        | Encrypted backup                                                                                  | M2c (logical export also from M1, see 18.2) |
| 03:17 daily        | Retention                                                                                         | M1                                          |
| 06:00 daily        | Reminders: DBS renewals, training expiry, consent review, round closing, rights-request due dates | M2b                                         |
| 1st of month 07:00 | Monthly report to the board: counts only                                                          | M2a                                         |

## 18.2 Backups

```mermaid
flowchart LR
  J[02:10 job] --> X[Export each D1 table in batches as JSON lines]
  X --> E[Encrypt with BACKUP_PUBLIC_KEY: random AES key wrapped with X25519 + ML-KEM-768]
  E --> B[(R2 BACKUPS, kept 90 days, object lock where available)]
  B -->|monthly| O[Offsite copy pulled by a trustee to an encrypted drive, D-29]
```

- SG_DB and VAULT_DB rows are already ciphertext; they are backed up the same way.
- The private backup key is offline (sealed record), so the Worker cannot read backups.
- M1 has D1 Time Travel (30 days on Paid) plus a weekly manual export by the founder until the backup job exists.
- **Restore test every 3 months**: restore into a fresh D1 in a scratch environment, run migrations and the retention job, check counts and a sample, then delete. Recorded in the health log.

## 18.3 Runbooks

| Runbook                        | Covers                                                             |
| ------------------------------ | ------------------------------------------------------------------ |
| Release to live                | Release PR, checks, Time Travel bookmark, approve, smoke, rollback |
| Restore                        | From Time Travel; from backup                                      |
| Rotate a secret                | Each secret in 14.6                                                |
| Add or remove an admin         | Access group, roles, sessions, vault collections, sealed record    |
| Someone leaves                 | Roles end, Discord unlink, vault rotation, mailbox reassignment    |
| Suspected breach               | P8 steps, breach log, who to tell                                  |
| Form spam attack               | Pause form, tighten rate limit, Turnstile mode                     |
| Mail domain set-up             | DNS, routing, sending, DMARC steps                                 |
| Safeguarding key holder change | Re-wrap keys, recovery ceremony                                    |
| M2c sunset                     | Section 9.4                                                        |
| Platform outage                | Status, what to tell people, paper fallback for meets              |

## 18.4 Continuity

- Two people must be able to run every critical task (P7 table): founder and a second maintainer (D-31).
- The sealed offline record holds: Cloudflare owner credentials and recovery codes, registrar, GitHub organisation owner, backup private key, emergency admin passkey, the recovery key location. Two trustees hold copies; opening it is logged.
- Code licence: the CIO gets a written licence or assignment of the code (S9, D-30).

## 18.5 Break-glass

Use of the sealed record or emergency admin is allowed when no normal admin can act and harm is likely. The user records why in the audit log (or, if the platform is down, on paper), and the independent trustee reviews within 24 hours. Credentials used are rotated afterwards.

## 18.6 Quarterly checks

Access list review, role assignments review, restore test, dependency audit, secret age review, audit-log hash chain verification, retention job results review. Independent trustee signs off the safeguarding parts.
