# M0 audit: server slice

Scope: `server/` (API routes, auth, admin guard, forms store/responses/submit/access, safeguarding, email, entry, middleware, plugins, headers, nonce, retention, tasks), `worker/entry.ts`, `migrations/db/*.sql`, and `tests/unit/server`, `tests/unit/migrations`. Read at main 40efd77. `bunx vitest run tests/unit/server tests/unit/migrations`: 26 files, 285 tests, all pass.

## 1. Overall judgement

This is the strongest part of the codebase. The security core is careful and mostly right. The OIDC client does PKCE S256, state and nonce in a sealed `__Host-` cookie, ES256 signature checks against a JWKS on the issuer's origin, and checks iss, aud, azp, exp, iat, nonce, `email_verified` and `auth_time`. Sessions keep only the SHA-256 of a random cookie and re-check with the provider every 15 minutes, using compare-and-set. The admin guard fails closed and checks the origin on every non-GET request. Every route checks a permission, and a fresh passkey check is enforced centrally. SQL is always bound. Every personal-data row gets a `delete_after` when it is stored. Logs carry codes only. The safeguarding crypto is textbook AES-256-GCM with AAD. I tried path tricks (`//api/admin`, `%61dmin`, upper case) against the router and none got past the guard; `requireActor` would stop them anyway.

The real problems are not in the plumbing but in whole flows that do not join up:

- Handed-over safeguarding disclosures go into a store that no route can read.
- The second approver (a trustee) cannot load the form they are asked to approve.
- The "different person" rule can be got round by someone holding two roles.
- The safeguarding item id is the response id in clear, against the plan's must-fix.

Around these sits dead code left from #194 and the Cloudflare Access era: the whole email sender, `readAdminJson` and the old retention helpers. The tests are behavioural, run in the Workers pool, and cover denial and step-up cases well. Their gaps match the gaps in the flows: no test that a trustee-only person can see what they approve, and no test that the lead can read an item.

## 2. Verdicts

| Module                                                                                    | Verdict                   | Reason                                                                                                                                                    |
| ----------------------------------------------------------------------------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `utils/auth/config.ts`, `crypto.ts`, `flow.ts`, `oidc.ts`, `actor.ts`                     | KEEP                      | Correct OIDC and PKCE, strict claim checks, HKDF-separated AES-GCM sealing, fail-closed config.                                                           |
| `utils/auth/sessions.ts`                                                                  | FIX                       | Sound design; small race in `recordReassertion` can leave a live refresh token unrevoked (SRV-12).                                                        |
| `api/auth/sign-in`, `callback`, `sign-out`; `api/admin/me`                                | KEEP                      | State checked before error/code, safe `next`, session replaced on sign-in, origin-checked sign-out.                                                       |
| `utils/admin/guard.ts`, `middleware/00`, `middleware/10`                                  | KEEP                      | Fails closed, origin check on actions, correct order, noindex.                                                                                            |
| `utils/admin/body.ts`                                                                     | FIX                       | Dead (`readAdminJson` has no caller) and its comment still talks about the Access token (SRV-09).                                                         |
| `api/admin/f/**` (form builder and response routes)                                       | FIX                       | Permission checks right, but approvers can't read what they approve (SRV-02); `readBody` instead of strict JSON; `withdraw` unaudited (SRV-11).           |
| `api/f/[slug].get.ts`, `[slug].post.ts`, `forms/submit.ts`                                | KEEP                      | Origin + Sec-Fetch-Site + content type, capped body, HMAC rate limit, Turnstile with hostname and action, no IP kept.                                     |
| `forms/access.ts`                                                                         | KEEP                      | Clear reader check with a 404 that gives nothing away.                                                                                                    |
| `forms/store.ts`                                                                          | FIX                       | Four-eyes rule only compares the last editor (SRV-03); schedule and cap columns can't be set by any route (SRV-06).                                       |
| `forms/responses.ts`                                                                      | FIX                       | Correct batching and audit, but list/read show rows past their date and truncate silently (SRV-10); duplicate move rows under a race (SRV-13); 609 lines. |
| `safeguarding/crypto.ts`                                                                  | KEEP                      | AES-256-GCM, random 96-bit IV, AAD binds id and version, non-extractable keys, strict key format.                                                         |
| `safeguarding/store.ts`, `handover.ts`                                                    | FIX                       | Insert-verify-delete is good, but nothing reads the store (SRV-01) and ids aren't HMAC'd (SRV-04).                                                        |
| `email/*`, `utils/email.ts`                                                               | FIX (delete)              | No production caller since #194; duplicate HMAC helper (SRV-07).                                                                                          |
| `entry/body-limit.ts`, `entry/worker.ts`, `worker/entry.ts`                               | KEEP                      | Counts real bytes before Nitro, keeps `scheduled`, 413 carries the headers.                                                                               |
| `utils/security-headers.ts`, `plugins/security-nonce.ts`, `utils/html-nonce.ts`           | KEEP                      | Strict CSP with per-response nonce stamped only on Nuxt's own tags; full header set.                                                                      |
| `utils/forms/turnstile.ts`, `rate-limit.ts`, `site-origin.ts`, `request.ts`, `handler.ts` | KEEP                      | Fail-closed, no `remoteip`, careful origin matching. Hand-rolled IPv6 parser is well tested.                                                              |
| `utils/forms/hmac.ts`                                                                     | KEEP                      | Fine; the comment says the email log uses it, which is wrong (SRV-07).                                                                                    |
| `utils/retention.ts`                                                                      | FIX                       | Core helpers fine; the old say hello and application helpers are dead (SRV-09).                                                                           |
| `utils/db/deletion.ts`, `tasks/retention/delete-expired.ts`                               | KEEP                      | One transaction, counts-only logging, safe with the audit trigger's clock. No 500-row batching as plan 15.3 says, fine at this size.                      |
| `migrations/db/0001`–`0012`                                                               | KEEP (applied, immutable) | STRICT, CHECKs, indexes on `delete_after`, guarded destructive move in 0011. Forward-looking design note in SRV-14.                                       |
| Tests in `tests/unit/server`, `tests/unit/migrations`                                     | KEEP                      | Behavioural, Workers pool, denied and stale-passkey cases covered. Gaps noted under SRV-01, SRV-02 and SRV-03.                                            |

## 3. Findings (most severe first)

### SRV-01: High, high confidence. Nobody can read a disclosure once it is passed to safeguarding

- **Where:** `server/safeguarding/store.ts:274-279,344-363`; `shared/auth/permissions.ts:31,68`. There is no `server/api/**/safeguarding*` read route and no `app/pages/safeguarding`.
- **What is wrong:** `list()` and `open()` are only called from tests. `safeguarding.read`, which the safeguarding lead holds, guards no route at all. The view the docs describe ("acting lead's view (#93)" in `handover.ts:11`, `docs/database.md:62-64`, and the "check it worked" step in `docs/runbooks/rotate-safeguarding-key.md`) went with the ADR-0010 engine in #194. Plan 09.4 requires `/safeguarding` for `safeguarding.read` with a fresh passkey check.
- **Failure scenario:** a central team member sees a disclosure in a say hello message and presses "Pass to safeguarding". The response is deleted from the general list and written as ciphertext that no page opens. Nobody is told it arrived. The lead never sees the concern. Under SG6, this is worse than leaving it in place.
- **Fix:** add `GET /api/admin/safeguarding` (list: ids and times only) and `GET /api/admin/safeguarding/[id]` (`open`, audited first), both `requirePermission('safeguarding.read', { fresh: true })`, plus a minimal page. Until that ships, make hand-over refuse (or hide the button), and fix the stale docs. Add a test that the lead can open an item and that a central team member cannot.

### SRV-02: High, high confidence. The second approver cannot see the version they are asked to approve

- **Where:** `server/api/admin/f/index.get.ts:8` and `server/api/admin/f/[id]/index.get.ts:14` need `forms.edit`. `approve.post.ts:11` needs `forms.approve_second`. In `shared/auth/permissions.ts:69`, `trustee` has `forms.approve_second` but not `forms.edit`.
- **What is wrong:** a trustee-only person gets 403 on the form list and on the form, so they cannot see the pending definition or learn the `revision` that `approve` needs. The store's docstring says "they approve exactly the version they were shown"; they cannot be shown it. The happy-path test (`f-forms.test.ts:445-474`) lets the trustee pass a revision it never had to read.
- **Failure scenario:** the secretary changes a form so that it needs a second approver. No trustee can act, so the change stalls. The only people who can approve are people holding both `secretary` and `trustee`, which leads straight into SRV-03.
- **Fix:** let `forms.approve_second` read forms that have a pending version (a read-only `GET` of the pending version and its problems), or give trustees a read permission. Add a test that a trustee-only session can load the pending version and approve it.

### SRV-03: Medium, high confidence. The "different person" rule only compares the requester and the last editor

- **Where:** `server/forms/store.ts:470-471`.
- **What is wrong:** `actor === working.requestedBy || actor === working.editedBy`. `edited_by` holds only the latest saver.
- **Failure scenario:** person A holds `secretary` and `trustee`. A writes a change that adds a special-category question. Secretary B makes any small save and asks to publish. A then approves their own change, and the second approval means nothing.
- **Fix:** refuse an approver who saved any revision of this draft. Record editors per revision (a small `forms_version_edits` table, or a JSON set column), or check `forms_versions` history and audit. Add a test for this case.

### SRV-04: Medium, high confidence. Safeguarding item ids are the response id in clear (plan 09.4 must-fix)

- **Where:** `server/safeguarding/handover.ts:175-205`; `migrations/db/0004_pass_to_safeguarding.sql:15`.
- **What is wrong:** plan 09.4 says `id` must be "HMAC of the source id, so the source cannot be found from it (review must-fix)". The code uses `item.id` directly. The audit log already holds `view_form_response` (the hand-over route calls `readResponse` first), `move_form_response` and `mark_replied` entries for the same id, so the log ties a concern to that response's history and actors for two years. Within the Time Travel window it also ties it to the form and the respondent. The planned `handed_over_by` column is also missing; the actor is only in `audit_log`.
- **Fix:** derive the item id as an HMAC of the response id under a dedicated secret, and keep idempotency by using that HMAC as the key. Record the decision on the ticket. A migration for existing rows is not possible without the key, so either leave old rows or re-key them in the planned re-encryption task.

### SRV-05: Medium, medium confidence. A failed or misconfigured hand-over gives no signal to the lead or anyone else

- **Where:** `server/safeguarding/handover.ts:215-231`.
- **What is wrong:** the reply is `unavailable` and a log code is written. No health or alert path exists. Together with SRV-01, no one is ever notified of a hand-over. Plan 09 expects the lead to learn of new items.
- **Fix:** when SRV-01 lands, show an unread count to `safeguarding.read` holders, and raise `safeguarding_handover_failed` on the health screen when it exists.

### SRV-06: Medium, high confidence. Opening dates, closing date and response cap cannot be set, so the "round close" retention backstop never applies

- **Where:** `migrations/db/0010_forms_engine_v2.sql:40-45`; `server/forms/responses.ts:42-47,68-70,255-266`. No route or store function writes `opens_at`, `closes_at` or `response_cap` (grep finds no writer).
- **What is wrong:** `isOpen`, the `full` reply, the CHECK-constraint string parsing in `storeResponse`, and `deleteAfterReceived`'s `form.closesAt ?? at` are reachable only in tests. For a `round_close` purpose (trustee applications), the date always counts from receipt.
- **Failure scenario:** an application whose decision takes longer than 6 months is deleted before a decision is made. That is privacy-safe, but it is not what P3 and D-12 describe, and staff are not warned.
- **Fix:** either add these fields to the settings route (with validation and audit), or remove the columns' code paths and say in `retention.ts` that the backstop is from receipt until rounds exist.

### SRV-07: Low, high confidence. The email sender is dead code

- **Where:** `server/email/*`, `server/utils/email.ts` (`queueEmail` is called only from `tests/unit/server/email/queue.test.ts`); also `server/utils/forms/hmac.ts:9-13`.
- **What is wrong:** since #194 nothing sends receipts. The module, its five files, its tests and the `email_log` writes are unused. `hmac.ts` says the email log uses `purposeHmac('email', ...)`, but `address-hmac.ts:52` has its own HMAC without the purpose prefix, so the code duplicates itself and the comment is wrong. Mail chunk work will replace this anyway.
- **Fix:** delete `server/email/`, `server/utils/email.ts` and their tests, or park them behind an issue. Keep the `email_log` table and deletion until a migration drops it. Fix the `hmac.ts` comment.

### SRV-08: Low, medium confidence. Audited GET routes can be triggered by a cross-site navigation

- **Where:** `server/api/admin/f/[id]/responses/export.get.ts`, `[rid].get.ts`, `responses/index.get.ts`; the guard checks the origin only for non-GET (`utils/admin/guard.ts:44`).
- **What is wrong:** the session cookie is SameSite=Lax, so a top-level link from another site sends it. The JSON is not readable cross-site, but an audit entry such as `export_form_responses` or `view_form_response` is written in the person's name for an action they did not mean to take. The export needs a fresh passkey, which narrows this to the 5 minutes after one.
- **Fix:** on audited GETs, refuse when `Sec-Fetch-Site` is present and not `same-origin` (as `isSameOriginJsonPost` does). One line in the guard for `/api/admin/` GETs would do it.

### SRV-09: Low, high confidence. Dead helpers and stale comments

- **Where:**
  - `server/utils/admin/body.ts`: `readAdminJson` has no caller, and line 11 mentions "the Access token".
  - `server/utils/retention.ts:14-17,47-70`: the hello and application helpers and constants are used only by `retention.test.ts`.
  - `server/safeguarding/handover.ts:11-13` and `store.ts:18`: describe a lead's view that does not exist.
  - `server/utils/forms/site-origin.ts:7-9`: the example preview pattern is the old workers.dev one.
- **Fix:** either adopt `readAdminJson` in every admin POST and PUT (a strict JSON content type is better than h3 `readBody`, which also parses form-encoded bodies), or delete it. Delete the dead retention helpers and keep only the ones that are used, with a test that the seeded purposes give the same dates. Update the comments.

### SRV-10: Low, high confidence. Response lists show rows past their date and cut off at 500 without saying so

- **Where:** `server/forms/responses.ts:304-307` (`LIMIT 500`, no `delete_after > now`) and `335-340`; the export filters correctly at line 425.
- **What is wrong:** a response past its deletion date stays listable and readable until the 03:17 job runs. A form with more than 500 responses hides the oldest with no hint.
- **Fix:** add `AND delete_after > ?` to the list and read queries. Return `complete: false`, or page with a cursor.

### SRV-11: Low, high confidence. Withdrawing a pending version is not audited and records no actor

- **Where:** `server/forms/store.ts:486-495`; `api/admin/f/[id]/withdraw.post.ts:8-9`.
- **What is wrong:** this matters for the four-eyes flow, because withdrawing resets `requested_by`.
- **Fix:** pass `actor.id`, and write a `withdraw_form_version` audit entry in the same batch. That needs an audit_log action, so a migration; see SRV-14.

### SRV-12: Low, medium confidence. Race in `recordReassertion` can leave a refresh token unrevoked

- **Where:** `server/utils/auth/sessions.ts:155-177`; `api/auth/callback.get.ts:214-221`.
- **What is wrong:** the old ciphertext is read, then the row is overwritten without a compare. If a concurrent `loadSession` rotates the token in between, the "old" token revoked is one the provider has already spent, and the rotated live one is overwritten without being revoked.
- **Fix:** a single `UPDATE … WHERE id_hash = ? AND refresh_ciphertext = ?` with retry, or `UPDATE … RETURNING` of the prior value inside one statement.

### SRV-13: Low, medium confidence. A concurrent identical move records a move that did not happen

- **Where:** `server/forms/responses.ts:512-542`.
- **What is wrong:** the `forms_moves` and audit inserts are guarded by `EXISTS (… stage = move.to)`, not by this batch's update. Two people pressing the same move at once each write a move row and an audit entry, though only one update changed the row. The second request returns `changed` but leaves a false history.
- **Fix:** guard the inserts with `WHERE changes() = 1`, as `recordEvent` does at line 116, and chain the audit entry on the move row's id.

### SRV-14: Low, medium confidence. Adding an audit action rebuilds the append-only log each time; staff ids are kept forever

- **Where:** `migrations/db/0004`, `0008`, `0010`, `0012` each copy, drop and rename `audit_log` to widen the `action` CHECK. `forms_forms.created_by` and `forms_versions.edited_by`, `requested_by`, `approved_by` and `published_by` keep `mail:<sub>` ids with no retention rule.
- **What is wrong:** every rebuild is a reviewed but real chance for a migration to rewrite audit history, and the churn will grow with the many actions P4 needs. Plan 15.1's test ("a table with personal data missing purpose and delete_after fails") does not exist.
- **Fix:** for new actions, move the action-to-table rule into code plus a narrow pattern CHECK (or a lookup table with an FK), so new actions need no rebuild. Add the plan 15.1 schema test that lists personal-data columns per table and requires a retention rule. Decide P3 for staff ids on form versions.

### Not defects (noted)

- The respondent's address and answers are stored in clear in `forms_responses` and `forms_answers` until plan 22's standard-tier encryption.
- Live `secrets.required` in `wrangler.jsonc` does not list `OIDC_CLIENT_SECRET`, `AUTH_SECRET` or `SAFEGUARDING_KEY`. The code fails closed (503 or `unavailable`), so this is safe, but deploys will not catch a missing key.
- Plan 19.1 differences: the plan expects a `/safeguarding` view (missing, SRV-01), HMAC'd item ids (SRV-04) and a batched retention registry. Reality is one hard-coded batch, which is adequate at this scale.

## 4. Suggested GitHub issues

### FIX

1. **Give the safeguarding lead a way to read handed-over items (SG6)**: add list and open admin routes behind `safeguarding.read` with a fresh passkey, audited before decrypting, and a minimal page. Until then, block "Pass to safeguarding". Fix the docs and runbook that describe the missing view. (SRV-01, SRV-05)
2. **Let the second approver see the pending version**: a read route for `forms.approve_second` holders showing the pending definition, settings, problems and revision. Add a test with a trustee-only session that loads and approves. (SRV-02)
3. **Four-eyes: refuse an approver who edited any revision of the draft**: record each saver per draft and check all of them in `approve`. Add a test with a dual-role author and a second secretary's trivial save. Also audit `withdraw` with its actor. (SRV-03, SRV-11)
4. **HMAC the safeguarding item id and record who handed over**: derive the id from the response id with a dedicated secret, keep the hand-over idempotent, and update plan 09 and docs/database.md. Needs the Security and the Privacy and Safeguarding Reviewers. (SRV-04)
5. **Forms: decide on opening and closing dates and the response cap**: either expose them in settings, with validation and audit, or remove the code paths and document that the trustee backstop counts from receipt. (SRV-06)
6. **Response list: hide rows past their date and page past 500**: filter `delete_after > now` in list and read, and return `complete` or a cursor. (SRV-10)
7. **Tighten two concurrency guards**: `moveResponse` inserts guarded by `changes() = 1`; `recordReassertion` as compare-and-set. Add regression tests. (SRV-12, SRV-13)
8. **Refuse cross-site navigations to audited admin GETs**: check `Sec-Fetch-Site` in the admin guard for GETs under `/api/admin/`, with a test. (SRV-08)
9. **Remove dead code from the ADR-0010 and Access era**: delete `server/email/`, `server/utils/email.ts` and their tests; delete `readAdminJson`, or adopt it in every admin POST and PUT; delete the old retention helpers; fix the stale comments in `hmac.ts`, `handover.ts`, `store.ts` and `site-origin.ts`. (SRV-07, SRV-09)
10. **Audit log without rebuilds, and the plan 15.1 schema test**: a migration that moves the action rules out of the table CHECK. Add a unit test that every personal-data table has a retention column. Decide retention for staff ids on form versions. (SRV-14)

### KEEP / REWRITE

- No REWRITE issues. The auth, guard, entry, headers, Turnstile, rate-limit and crypto modules need no ticket.
