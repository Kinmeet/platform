# Roll back a bad release

- **Who may do this:** the founder. Anyone on the team may spot the problem, gather what is below and prepare the revert pull request.
- **Access needed:** Cloudflare dashboard on the Kinmeet account with Workers edit; GitHub admin on `Kinmeet/platform` for the follow-up release
- **Time needed:** 10 minutes for the rollback; target is service back within 1 hour (P7)
- **Last tested:** not yet. Written 15 December 2026 (#202).

Background: [deploys.md](../deploys.md#rolling-back) and plan [16.2](../plan/16-infrastructure-and-deploys.md#162-pipeline).

## When to use this

Live (https://kinmeet.org.uk) is broken, or doing something harmful, and the cause is the latest release. If the cause is a Cloudflare outage or a setting outside the code, rolling back won't help.

If personal data may have been exposed, this is also a suspected breach: tell the founder at once and follow P8 alongside these steps.

## The rule: code goes back, the database goes forward

- A rollback changes which **code** runs. It does not undo migrations, and it does not change data.
- The previous code must therefore run against the newer schema. The migration rules make sure it can ([migrations](migrations.md)): a release only ever adds to the schema in a way the code on live already copes with.
- A data problem is fixed forward, with a new migration or a fix in the code. A D1 Time Travel restore of live is a last resort, for lost or corrupted data only (see the end of this runbook).

## Steps

1. **Find the last good version.** In the Cloudflare dashboard, switch to the **Kinmeet** account, open **Workers & Pages**, then `platform`, then **Deployments**. The version before the bad release is usually the one above the current one. Check its date matches the previous release.
2. **Roll back.** Select that version and choose **Rollback**. Give a short reason, such as "Release 16 December broke the forms list". It takes effect within seconds. The founder can do the same from the command line:

   ```sh
   bunx wrangler rollback <version-id> --name platform --message "<reason>"
   ```

   **Secrets:** each version keeps the secrets it was deployed with, because changing a secret creates a new version ([Versions](https://developers.cloudflare.com/workers/versions-and-deployments/#versions)). So the rolled-back version runs with its **old** secret values, not the current ones. If a secret changed after the target version, Cloudflare asks for an extra confirmation before the rollback ([changelog, 20 June 2024](https://developers.cloudflare.com/workers/platform/changelog/#2024-06-20)). The dashboard shows a warning, and `wrangler rollback` lists the changed secret names and asks you to confirm.
   - If secrets are listed, **stop** and check whether any was rotated for a security reason (a leaked or retired value, for example `AUTH_SECRET`, `OIDC_CLIENT_SECRET` or a hashing key). Confirming would bring the retired value back.
   - If one was, don't confirm. Roll back to a version from after the rotation instead, or fix forward, and tell the founder.
   - If none was rotated for a security reason (for example a secret was only added), you may confirm. The older code simply doesn't read the new one.
   - The safeguarding keys are founder-only ([safeguarding data rule](../../.claude/rules/safeguarding-data.md)). If `SAFEGUARDING_KEY` or `SAFEGUARDING_KEY_PREVIOUS` is listed, only the founder decides whether to go ahead.

   Cloudflare refuses a rollback to a version whose R2 bucket, KV namespace or queue no longer exists ([Rollbacks, limits](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/#limits)). If that happens, roll back to a later version that still matches, or fix forward.

3. **Tell the team** on the release pull request: what broke, the version rolled back to and the time.
4. **Make it stick.** The next build of `live` deploys whatever is on `live`, bad change included. So:
   1. open a pull request on `main` that reverts the bad change (`git revert` of its commit on a new branch), or fixes it;
   2. let it go through CI and review as normal;
   3. release it with the [release runbook](release.md).

   Don't commit to `live` directly. Changes reach `live` only by merging `main`.

## Check it worked

- https://kinmeet.org.uk answers and the broken behaviour is gone.
- **Deployments** shows the rolled-back version at 100%.
- The **Check deployed site** workflow runs only when a Workers Builds check run completes, and has no manual trigger. A dashboard rollback isn't a build, so it doesn't run. To check again, open the workflow's last run for `live` in the GitHub **Actions** tab and choose **Re-run all jobs**; it loads the site as it is now.

## If something goes wrong / how to undo

- **To undo the rollback,** roll forward the same way: choose the newer version under **Deployments**.
- **The older code fails on the newer schema:** a migration broke the rules. Don't restore the database. Fix forward: a pull request to `main` with code that works on the current schema, released straight away.

### Last resort: restore live data with Time Travel

Only for lost or corrupted data that can't be fixed forward, and **only the founder** decides and runs it. A restore overwrites the whole `kinmeet-live` database in place. It undoes every write since the bookmark: form responses, the audit log and the safeguarding records included ([safeguarding data rule](../../.claude/rules/safeguarding-data.md)). Agents can't run it; the hooks refuse it.

1. Find the bookmark recorded on the release pull request ([release runbook](release.md), step 4), or get one for a time with `bunx wrangler d1 time-travel info kinmeet-live --timestamp=<time> --env live --config wrangler.jsonc`.
2. Roll the code back first (steps above) to the version that matches that schema.
3. Restore: `bunx wrangler d1 time-travel restore kinmeet-live --bookmark=<bookmark> --env live --config wrangler.jsonc`. Wrangler prints the bookmark from just before the restore; keep it, because restoring to it undoes the restore.
4. Record what was lost (counts only, never content) and why, as P7 asks. Restores are possible for 30 days back on Workers Paid ([Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)).
