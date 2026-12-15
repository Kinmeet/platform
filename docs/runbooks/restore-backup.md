# Restore a database

- **Who may do this:** live: **the founder only**. The staging rehearsal: the founder or another Cloudflare account admin (a person, under P7). Never an agent: a restore rolls back the whole database, the safeguarding records included, and agents never change those on any real database ([safeguarding data rule](../../.claude/rules/safeguarding-data.md)). The hooks refuse a Time Travel restore of a live database.
- **Access needed:** Wrangler signed in to the Kinmeet Cloudflare account with D1 edit. Never a secret value.
- **Time needed:** 15 minutes for the restore itself; target is service back within 1 day (P7)
- **Last tested:** not yet. Written 15 December 2026 (#295). Rehearse on staging before relying on it. Plan 18.2's quarterly test restore into a fresh database comes with the backup job at M2c.

Background: plan [18.2 Backups](../plan/18-operations-and-continuity.md#182-backups) and [18.3](../plan/18-operations-and-continuity.md#183-runbooks), Cloudflare [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/). The live restore steps are also the last section of the [rollback runbook](rollback.md#last-resort-restore-live-data-with-time-travel); this runbook adds the checks around them and the staging rehearsal.

## When to use this

Only for data that is lost or corrupted and can't be fixed forward with a migration or a code fix. A bad release is a [rollback](rollback.md) of the code, never a restore. A failed migration is fixed forward ([migrations](migrations.md#if-a-migration-fails-on-live)).

## What you need to know first

- **Time Travel is the only backup today.** It is always on and keeps every minute for 30 days on Workers Paid (D-03). The encrypted backup job and the `kinmeet-live-backups` bucket come at M2c (M2c-4); until then the founder takes a weekly manual export (18.2). Restoring from those backups gets its own steps here when the job exists.
- **A restore overwrites the whole database in place.** It cancels queries in flight. Every write since the restore point is gone: form responses, sign-in sessions, the audit log and the safeguarding records. There is no restore of one table.
- **A restore can be undone.** Wrangler prints the bookmark from just before the restore. Restoring to that bookmark undoes it, as long as it is within 30 days. Cloudflare allows 10 restores per 10 minutes per database ([D1 limits](https://developers.cloudflare.com/d1/platform/limits/)).
- **Code and schema must match.** A restore to before a migration brings the old schema back. Roll the code back to the version that matches first ([rollback](rollback.md)).

## Steps: restore live

1. **Decide.** The founder decides, and records why in the incident or release pull request. If personal data may have been exposed or lost, this is also a suspected breach: follow P8 alongside these steps.
2. **Find the restore point.** Use the bookmark recorded on the last release pull request ([release runbook](release.md), step 4), or get the bookmark for a time (UTC):

   ```sh
   bunx wrangler d1 time-travel info kinmeet-live --timestamp=<time> --env live --config wrangler.jsonc
   ```

3. **Roll the code back first** if the restore point is before a migration ([rollback](rollback.md), steps 1 and 2).
4. **Restore:**

   ```sh
   bunx wrangler d1 time-travel restore kinmeet-live --bookmark=<bookmark> --env live --config wrangler.jsonc
   ```

   Wrangler asks you to confirm, then prints the bookmark to undo the restore. Copy it into the incident record straight away.

5. **Keep the admin closed.** Tell everyone with an admin role not to use it until step 9 is done. Data removed since the restore point is back: answers past their retention, ended sessions and removed roles ([database.md](../database.md#copies-outside-the-tables)).
6. **Let the deletion job run** before anyone uses the data ([deletion job](../database.md#deletion-job)). Check its log shows a run after the restore.
7. **Re-check hand-overs.** The acting safeguarding lead, never an agent, checks every disclosure handed over since the restore point. A hand-over made after it has come back in clear in the form's responses list, so the lead hands it over again and removes the general copy ([database.md](../database.md#interim-safeguarding-store-safeguarding_items)).
8. **End every session** by rotating `AUTH_SECRET` ([rotate secrets](rotate-secrets.md)), which signs everyone out within 15 minutes (the next session re-check), and re-apply any role change made since the restore point.
9. **Open the admin again**, at least 15 minutes after step 8, and record what was lost: the time window and counts only, never content, as P7 asks.

## Steps: rehearse on staging

Staging is the shared Preview database, `kinmeet-staging`, with made-up data only. Every Preview uses it, so tell the team first: their Previews lose any writes made after the restore point.

1. Note the current bookmark, so you can undo:

   ```sh
   bunx wrangler d1 time-travel info kinmeet-staging --config wrangler.preview-migrations.jsonc
   ```

2. Note the time (UTC), then make a visible, made-up change on staging (https://preview.kinmeet.org.uk), for example a form response from "Test Organiser" with an `example.com` address, or an edit to a draft form.
3. Get the bookmark for that earlier time and restore to it:

   ```sh
   bunx wrangler d1 time-travel info kinmeet-staging --timestamp=<time> --config wrangler.preview-migrations.jsonc
   bunx wrangler d1 time-travel restore kinmeet-staging --bookmark=<bookmark> --config wrangler.preview-migrations.jsonc
   ```

4. Check on staging that the made-up change has gone.
5. If the rehearsal went wrong, restore to the bookmark from step 1.
6. Record the date, who ran it and how long it took under **Last tested** above, and in the health log (18.2).

## Check it worked

- Live: https://kinmeet.org.uk answers, the admin forms list opens, and `bunx wrangler d1 migrations list kinmeet-live --env live --remote --config wrangler.jsonc` shows the schema you expected. Agents may run this one.
- The **Check deployed site** workflow passes when re-run on its last `live` run.
- The restore shows in the account's audit log as a Time Travel event ([D1 audit logs](https://developers.cloudflare.com/d1/observability/audit-logs/)).

## If something goes wrong / how to undo

- **Wrong restore point:** restore again to the right bookmark. Older bookmarks are kept; a restore removes none.
- **Undo the restore:** restore to the bookmark Wrangler printed in step 4.
- **The code fails on the restored schema:** roll the code back to the matching version ([rollback](rollback.md)), or fix forward.
