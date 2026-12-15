# Admin page

`/admin` is the admin home: a link to the forms (#173, [ADR-0011](adr/0011-forms-engine-port.md)) and, for the safeguarding lead and deputy only, a link to [safeguarding](#safeguarding) with how many handed-over items nobody has opened yet. Every form, say hello and the role applications included, is built, published and answered through the forms screens at `/admin/forms`. The ADR-0010 lists of say hello messages and applications, and their **Mark replied** and **Mark outcome told** buttons, were removed in phase 4 (#194); each response's screen now records a reply or a told outcome.

## Signing in

People sign in with a **platform passkey** (#232, ADR-0016) or, until the switch-over, through **Kinmeet mail** with their own `name@` address (#174, [ADR-0012](adr/0012-sign-in-through-kinmeet-mail.md)). See [api/passkeys.md](api/passkeys.md) for the passkey routes. Cloudflare Access is no longer what lets people in; staging may stay behind Access as an extra outer layer, but the app does not read its token.

- `server/middleware/10.admin-sign-in.ts` runs on `/admin` and `/api/admin` after the security headers middleware, so a refusal still carries the P5 headers. It loads the session behind the `__Host-kinmeet_session` cookie and puts the person on the event as `event.context.actor`.
- Signed out: an admin page redirects to `/sign-in?next=<page>`, which offers a passkey and Kinmeet mail; the API answers `401` with `{ ok: false, error: "signed_out", signIn: "/sign-in" }`.
- Sign-in not set up (neither Kinmeet mail's client id, secret and AUTH_SECRET, nor the standard-tier keys for platform sessions), Kinmeet mail unreachable at a re-check, or the keys missing for a platform session: `503`. Nothing is let through.
- Actions (`POST`, `PUT`) must also come from this environment's own origin (`SITE_ORIGIN`).
- **Signing out** (`POST /api/auth/sign-out`, #208) is the one exception. The admin bar's Sign out is a plain form, so it works without JavaScript and before the page's scripts load. Under our `Referrer-Policy: no-referrer`, a browser sends `Origin: null` on that form post, so the route accepts a missing `Origin` or `Origin: null` only when the browser's own `Sec-Fetch-Site` header is `same-origin`, which a page can't set. A real `Origin` is still checked against `SITE_ORIGIN` and wins; `cross-site`, `same-site`, `none` or no `Sec-Fetch-Site` is refused. A navigation (`Sec-Fetch-Mode: navigate`, or `Accept: text/html` without `Sec-Fetch-Mode`) gets a `303` to `/` once signed out, or to `/admin?sign_out=refused` if refused; a script gets JSON. Signing out only ends a session, so this is safe there. No other route gets this exception: anything that changes data keeps the strict origin check.
- Each route calls `requirePermission(event, "<permission>")` (`server/utils/auth/actor.ts`). Permissions come from the person's P4 roles (`shared/auth/permissions.ts`). A role without the permission gets `403` with `data.error: "forbidden"`.
- Publishing or opening a form, a second approval, exporting, deleting now and reading safeguarding also need a passkey check within the last 5 minutes. Without one the `403` has `data.error: "step_up_required"` and `data.confirm: "/api/auth/sign-in?confirm=1"`. The page sends the browser there with `&next=<its own path>`; Kinmeet mail asks for the passkey again and the browser comes back. Someone signed in with a platform passkey is sent on to `/passkey/confirm`, which checks their own passkey on the platform.

Roles are granted in Kinmeet mail (Admin, Apps, then the account), using the P4 role ids in `shared/privacy/roles.ts`. The platform asks Kinmeet mail again every 15 minutes, so removing a role, disabling the account or signing out of Kinmeet mail ends access within 15 minutes. A platform session is checked against `people` and `role_assignments` on every request, so an ended role or a suspension takes effect at once.

Variables (not secrets), set per environment in `wrangler.jsonc` because Previews do not inherit production vars. `tests/unit/config/sign-in.test.ts` checks them:

| Variable              | Value                                                                            |
| --------------------- | -------------------------------------------------------------------------------- |
| `OIDC_ISSUER`         | Kinmeet mail's address, `https://mail.kinmeet.org.uk`                            |
| `OIDC_CLIENT_ID`      | This environment's client id from Kinmeet mail, Admin, Apps. Empty means not set |
| `OIDC_ADDRESS_DOMAIN` | `kinmeet.org.uk`: only addresses here may sign in                                |

Secrets, set by the founder per environment: `OIDC_CLIENT_SECRET` (shown once when the app is registered) and `AUTH_SECRET` (at least 32 random characters; changing it signs everyone out).

## Forms

- `/admin/forms` lists the forms; `/admin/forms/<id>` is the builder, with publishing and the second approver; `/admin/forms/<id>/responses` lists a form's responses, newest first, and opens one at a time. Their routes are in the [admin forms API](api/admin-forms.md).
- **Export to a spreadsheet** (needs `submissions.export` and a passkey check in the last 5 minutes) makes a CSV file of every response, one row each (a response past its deletion date is left out even if the nightly job has not removed it yet), with a column for every question of every version. A check first says what the file holds and that it should be kept only where the form's readers can reach it and deleted when finished with. The file is made in the browser; the export is recorded as `export_form_responses`. Cells a spreadsheet would run as a formula start with an apostrophe, and hidden direction characters show as their code.
- Each response's screen shows its answers against the version it was sent on, moves it through the form's stages (a decision needs a reason), records a reply or a told outcome (which moves its deletion date on as P3 says), passes free text to safeguarding, and deletes it early after a passkey check.
- A trustee application's answer about knowing a founder is shown as the applicant gave it. It is never stored as a flag and never counted or summarised.
- Every answer is shown as text, never as HTML.

## Safeguarding

`/admin/safeguarding` is the acting safeguarding lead's view (#93, plan 09.4, SG6). It is the only place a concern passed to safeguarding can be read.

- Only `safeguarding.read` reaches it. The `safeguarding_lead` role (the lead and the deputy) is the only role that holds it, and it always needs a passkey check in the last 5 minutes, for the list as well as an item.
- The list shows when each item was passed on and whether anyone has opened it, newest first, and nothing from inside it. "Opened" means an `open_safeguarding_item` entry names it in the audit log.
- Opening one decrypts it in the Worker, then writes `open_safeguarding_item` to the audit log, and only then returns it; if that write fails, nothing is shown. An item that can't be decrypted writes no entry, so it stays "not yet opened" and counted, and the log gets `safeguarding_open_failed` with the item id (Ezra, #244). The page sends one request per click, never retries and refuses a second click while one is opening.
- Only the page itself may call these routes: a request with `Sec-Fetch-Site` other than `same-origin` gets `403`, so a link from another site can't open an item in the lead's name (SRV-08).
- An opened item shows who passed it on (sealed in the item since #117), when it first arrived and the form it came from. "Passed on by" is whoever first started the hand-over: if their attempt failed part-way and someone else finished it, the audit entry names the person who finished it.
- There is no search, copy, export, print, change or delete. Every reply is `Cache-Control: no-store`, and the decrypted text lives only in the page's memory until the lead leaves or reloads it.
- The admin home shows the link to anyone holding `safeguarding.read`, and asks `/api/admin/me` for the count of unopened items (`safeguardingUnopened`). It needs no passkey check and no key, so the lead learns something is waiting even when the key is missing. It is `"unknown"` when the count can't be read (the page says it couldn't check) and `null` for anyone else.
- The route is `/admin/safeguarding`, not the `/safeguarding` of plan 09.4, so the admin sign-in middleware guards it with no new path rules.
- Routes: `GET /api/admin/safeguarding` (`{ ok: true, items: [{ id, handedOverAt, opened }] }`) and `GET /api/admin/safeguarding/<id>` (`{ ok: true, item }`). Without the key either answers `503 unavailable`; an id of the wrong shape or an item that is not there answers `404 not_found` and writes no audit entry; one that cannot be decrypted, or whose audit entry can't be written, answers `503 unavailable` with a code-and-id log.

## Directory

`/admin/directory` lists colleagues, and `/admin/directory/groups` lists local groups and teams (#234, plan 08.3, identity 2d).

- Needs `directory.read`, which every P4 role holds except the developer's (plan 5.6: no personal data). Helpers (#231) don't get it: P4 says they can't read other people's data. It needs no passkey check, and reads are not audited: the directory holds community names, roles and groups only, the same for every reader.
- People are listed by community name only, with their roles (their own and those that come with a team they are in, nested groups included, by the same rules as `activeGrants`) and the groups they were added to. Only `active` accounts appear: invited, suspended and closed accounts are left out. No sign-in address, mailbox, legal name, photo, phone number or location is ever read or sent; the sign-in address column is not even selected.
- The groups page shows each group's managers, members, the roles its members hold through it, the groups inside it and the groups it sits inside.
- Route: `GET /api/admin/directory` (`{ ok: true, people: [{ id, callName, roles, groups }], groups: [{ id, slug, name, kind, roles, managers, members, subgroups, parents }] }`), read in a fixed handful of queries however many people there are. Without the data key or blind index key it answers `503 unavailable`. Every reply is `Cache-Control: no-store`.
- There is no org chart yet: whether one is wanted goes to the founder (#234).

## Audit log

`audit_log` holds the time, the signed-in person's id (`mail:<subject>`, an opaque id from Kinmeet mail, never an email address; entries from before #174 hold an Access user id), the action and the target row's id. It never copies anything from the row. Reading a form's responses is recorded as `view_form_responses` against the form, and opening one as `view_form_response` against the response, before anything is read (Nadia and Ezra, #51). A view entry names the form or response but holds nothing from it, so the log never becomes a second index of the data. The forms screens record `create_form`, `publish_form_version`, `request_second_approval`, `approve_form_version`, `open_form`, `close_form` and `export_form_responses` against the form, and `move_form_response`, `mark_replied`, `mark_outcome_told` and `delete_form_response` against the response; saving a draft is not recorded, because nothing reaches the public until it publishes. Entries written by the ADR-0010 screens (`view_hello_messages`, `view_applications`, `view_form_submissions` and the marks on the old tables) are kept as they were until their own dates. Each entry is kept for 2 years (a Phase 1 rule, pending a P3 row) and has its own `delete_after`. Database triggers refuse every update, and refuse a delete until the entry's `delete_after` has passed, so the deletion job can remove expired entries but nothing can remove a current one.
