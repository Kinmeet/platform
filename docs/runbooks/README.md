# Runbooks

Step-by-step procedures for running and recovering the platform. They exist so that someone new can keep Kinmeet running without the original developer (P7 Continuity and handover).

Every runbook is written so that a capable volunteer who has never seen the code can follow it. Each one lists who may carry it out, what access it needs, the exact steps, how to check it worked, and how to undo it.

**Never** put secrets, recovery codes or personal data in a runbook. Say where the secret is kept (for example "the sealed offline record" or "Worker secret `NAME` in the staging environment"), never its value.

## Runbooks

Owner: the Docs Writer, with the Tech Lead. The list follows P7 and plan [18.3](../plan/18-operations-and-continuity.md#183-runbooks). How deploys work overall is in [deploys.md](../deploys.md).

| Runbook                                                    | Covers (from P7)                                                                                                                                          | Status                                    |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `dev-setup.md`                                             | Set up a development machine and run the app and tests locally                                                                                            | Planned (Sprint 0)                        |
| [`release.md`](release.md)                                 | Release `main` to live: the release pull request, checks, Time Travel bookmark, the founder's merge, checking the result                                  | Written (#202)                            |
| [`rollback.md`](rollback.md)                               | Roll back a bad release to the previous Worker version (target: 1 hour), and the founder-only Time Travel restore                                         | Written (#202)                            |
| [`migrations.md`](migrations.md)                           | Where D1 migrations run, the forward-only and expand-then-contract rules, and a migration that fails on live                                              | Written (#202)                            |
| [`restore-backup.md`](restore-backup.md)                   | Restore from D1 Time Travel (founder only on live) and the staging rehearsal; the encrypted backup and quarterly restore test come at M2c (target: 1 day) | Written (#295); backup part planned (M2c) |
| [`rotate-secrets.md`](rotate-secrets.md)                   | Rotate Worker secrets and API tokens, including after the sealed record is opened                                                                         | Written (#295)                            |
| `add-admin.md`                                             | Add or remove an admin: Kinmeet mail account and P4 roles, Cloudflare, GitHub, and the Access group for Previews                                          | Planned                                   |
| `break-glass.md`                                           | Time-limited access to live data, approved by a trustee and logged, ended within 24 hours                                                                 | Planned (M2)                              |
| `account-recovery.md`                                      | Regain a locked or compromised Cloudflare or GitHub account using the second admin and the sealed record (target: 2 days)                                 | Planned                                   |
| [`rotate-safeguarding-key.md`](rotate-safeguarding-key.md) | Rotate the interim safeguarding store's key (#95), keeping old records readable                                                                           | Drafted (re-encryption task not built)    |
| `safeguarding-key-recovery.md`                             | Use the recovery key with two trustees to re-wrap safeguarding records (target: 1 week)                                                                   | Planned (M2c)                             |
| [`rotate-data-key.md`](rotate-data-key.md)                 | Rotate the standard-tier `DATA_KEY` (ADR-0015), and what a `BLIND_INDEX_KEY` rotation involves                                                            | Drafted; blocked at step 6 (#348)         |
| [`reseed-previews.md`](reseed-previews.md)                 | Empty the shared Preview database, which the deletion job never reaches                                                                                   | Written (#115)                            |
| [`pr-reviews.md`](pr-reviews.md)                           | Record a reviewer's verdict on a pull request as the reviewer bot                                                                                         | Written (needs `REVIEWER_TOKEN`)          |
| [`retire-mailbox.md`](retire-mailbox.md)                   | Close a person's account before their Kinmeet mailbox is retired or reused                                                                                | Written (#416)                            |

## Template

```markdown
# Title

- **Who may do this:** role
- **Access needed:** accounts or permissions, never values
- **Time needed:** rough estimate
- **Last tested:** date and by whom

## When to use this

## Before you start

## Steps

1. ...

## Check it worked

## If something goes wrong / how to undo
```
