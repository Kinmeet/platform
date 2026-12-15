# Admin page

`/admin` is the founder's page for say hello messages and applications (#32). It is read-only apart from two actions: **Mark replied** and **Mark outcome told**. Each records its date, moves the row's deletion date on as P3 says, and writes an entry to the append-only `audit_log` table.

## Signing in

People sign in through **Kinmeet mail** with their own `name@` address (#174, [ADR-0012](adr/0012-sign-in-through-kinmeet-mail.md)). Cloudflare Access is no longer what lets people in; staging may stay behind Access as an extra outer layer, but the app does not read its token.

- `server/middleware/10.admin-sign-in.ts` runs on `/admin` and `/api/admin` after the security headers middleware, so a refusal still carries the P5 headers. It loads the session behind the `__Host-kinmeet_session` cookie and puts the person on the event as `event.context.actor`.
- Signed out: an admin page redirects to `/api/auth/sign-in?next=<page>`; the API answers `401` with `{ ok: false, error: "signed_out", signIn: "/api/auth/sign-in" }`.
- Sign-in not set up (no client id, secret or AUTH_SECRET) or Kinmeet mail unreachable at a re-check: `503`. Nothing is let through.
- Actions (`POST`, `PUT`) must also come from this environment's own origin (`SITE_ORIGIN`).
- Each route calls `requirePermission(event, "<permission>")` (`server/utils/auth/actor.ts`). Permissions come from the person's P4 roles (`shared/auth/permissions.ts`). A role without the permission gets `403` with `data.error: "forbidden"`.
- Publishing or opening a form, a second approval, exporting, deleting now and reading safeguarding also need a passkey check within the last 5 minutes. Without one the `403` has `data.error: "step_up_required"` and `data.confirm: "/api/auth/sign-in?confirm=1"`. The page sends the browser there with `&next=<its own path>`; Kinmeet mail asks for the passkey again and the browser comes back.

Roles are granted in Kinmeet mail (Admin, Apps, then the account), using the P4 role ids in `shared/privacy/roles.ts`. The platform asks Kinmeet mail again every 15 minutes, so removing a role, disabling the account or signing out of Kinmeet mail ends access within 15 minutes.

Variables (not secrets), set per environment in `wrangler.jsonc` because Previews do not inherit production vars. `tests/unit/config/sign-in.test.ts` checks them:

| Variable              | Value                                                                            |
| --------------------- | -------------------------------------------------------------------------------- |
| `OIDC_ISSUER`         | Kinmeet mail's address, `https://mail.kinmeet.org.uk`                            |
| `OIDC_CLIENT_ID`      | This environment's client id from Kinmeet mail, Admin, Apps. Empty means not set |
| `OIDC_ADDRESS_DOMAIN` | `kinmeet.org.uk`: only addresses here may sign in                                |

Secrets, set by the founder per environment: `OIDC_CLIENT_SECRET` (shown once when the app is registered) and `AUTH_SECRET` (at least 32 random characters; changing it signs everyone out).

## What it shows

- Every message and application with its received date and deletion date.
- For applications, "Conflict to declare" is worked out when the row is read, from the applicant's own answer about knowing a founder (`friend_or_acquaintance` or `not_sure`). It is never stored as a flag and never counted or summarised.

## Form builder

The form builder (ADR-0010 phase B, #160) lets the founder create forms, save a draft, check and preview it, publish it as a new version, and open or close a form, and lists any stored form's submissions. Its routes are in the [admin forms API](api/admin-forms.md). A version that needs a second approval can't publish in Phase 1.

## Audit log

`audit_log` holds the time, the signed-in person's id (`mail:<subject>`, an opaque id from Kinmeet mail, never an email address; entries from before #174 hold an Access user id), the action and the target row's id. It never copies anything from the row. Each fetch of either list is also recorded, as one `view_form_submissions` entry for each form the list shows (say hello, or each application form), because the lists show full content (Nadia and Ezra, #51). Entries from before #156 used `view_hello_messages` and `view_applications`, and are kept as they were. A view entry names the form but no rows, so the log never becomes a second index of the data. The list is read only after its view entry is written. The form builder records `create_form`, `publish_form_version`, `open_form` and `close_form` against the form's id; saving a draft is not recorded, because nothing reaches the public until it publishes, and the draft keeps who saved it last. Each entry is kept for 2 years (a Phase 1 rule, pending a P3 row) and has its own `delete_after`. Database triggers refuse every update, and refuse a delete until the entry's `delete_after` has passed, so the deletion job can remove expired entries but nothing can remove a current one.
