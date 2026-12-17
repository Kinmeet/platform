# 05 Identity and access

[Back to the index](00-index.md)

_Rewritten on 15 December 2026 to match ADR-0012 (sign-in through Kinmeet mail, now live) and the founder's direction that day: Kinmeet mail is a short-term bridge, sign-in moves into the platform in stages, and accounts follow the model in 5.1._

## 5.1 Who signs in, and how (founder, 15 Dec)

| Kind                  | Who                                                                                                                                                                                                                         | Kinmeet address                                                       | How they sign in                                                                                            | What they can do                           |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| **Managed account**   | Anyone who needs **frequent or sensitive** access: organisers, central team, trustees, safeguarding lead and deputy, group safeguarding contacts, and regular helpers (given ad hoc, when someone starts helping regularly) | Yes, `name@kinmeet.org.uk` (their community name, never a legal name) | Now: Kinmeet mail (OIDC). Later: the platform's own sign-in (5.3)                                           | Their P4 roles                             |
| **Own-email account** | Other helpers: occasional, with no sensitive access                                                                                                                                                                         | No. They use the address they gave when they applied                  | Platform sign-in (5.3). **Not possible on the bridge**, because Kinmeet mail only signs in its own accounts | A narrow helper role for their group (5.4) |
| **Public**            | Everyone else, including applicants                                                                                                                                                                                         | No                                                                    | Never signs in                                                                                              | Public site and forms                      |
| **Discord bot**       | Machine                                                                                                                                                                                                                     | No                                                                    | HMAC-signed requests ([13](13-discord-bot-api.md))                                                          | Bot API only                               |

- **Email addresses from volunteers** are collected on their application so we can write to them about it. That address is the one an own-email account signs in with if they become a helper. When someone gets a managed account, their `name@` address takes over for Kinmeet business, and the personal address follows the volunteer record's retention.
- There are no helper passes or accountless access.
- Staging and Previews stay behind Cloudflare Access as an outer layer (ADR-0014). The app ignores it.

## 5.2 Now: sign-in through Kinmeet mail (ADR-0012, live 15 Dec)

```mermaid
sequenceDiagram
  participant B as Browser
  participant P as Platform (kinmeet.org.uk)
  participant M as Kinmeet mail (mail.kinmeet.org.uk)
  B->>P: GET /admin
  P-->>B: redirect to M /authorize (code + PKCE S256, state, nonce in sealed cookie)
  B->>M: two-step sign-in (passkey, or password + code)
  M-->>B: redirect /api/auth/callback?code
  P->>M: token request (client secret)
  P->>P: check ES256 ID token, iss, aud, nonce, amr hwk|mfa, address domain, at least one P4 role
  P-->>B: __Host-kinmeet_session (D1 keeps only the SHA-256), 12 hours
  loop every 15 minutes
    P->>M: refresh (one request at a time, compare-and-set on checked_at)
    M-->>P: if refused, the session is deleted at once
  end
```

- Roles are P4 role ids, granted per app in Kinmeet mail (hyphens in mail, mapped to underscores).
- **Fresh passkey check** (publish, second approval, export, delete now, safeguarding read): the browser goes back to mail with `prompt=login` (no `max_age`, which Kinmeet mail keeps after the sign-in and would loop on). The answer is accepted only if it's the same person, `amr` includes `hwk` and `auth_time` is within 2 minutes.
- Fails closed (503) if configuration is missing or mail can't be reached.
- **Known limits of the bridge:** own-email accounts can't sign in; removing someone takes up to 15 minutes to reach the platform; whoever controls Kinmeet mail can grant roles; if mail is down, nobody can get into admin (R13). Since 17 December 2026 (the founder), each mail sign-in also makes or links the person's People record and, while they have no passkey, keeps the copyable mail roles (`central_team`, `developer`) in step on the platform, adding and ending them; other roles are granted on the platform (ADR-0016, "Link to mail").

## 5.3 Target: the platform's own sign-in

Built in migration chunk 2 (own-email accounts) and finished in chunk 5 (managed accounts) ([08.5](08-mail-platform.md#85-migration-chunks)). The platform becomes the identity provider for everyone, and Kinmeet mail's sign-in is switched off at the end.

- **Passkeys**, with RP ID `kinmeet.org.uk`, so the same passkey works on any Kinmeet subdomain. PRF is requested at registration so that people who need it can unlock sealed data ([22](22-encryption-by-default.md)). Kinmeet mail's passkeys use RP ID `mail.kinmeet.org.uk` (checked 15 Dec) and can't be moved over, so managed accounts enrol again once.
- **Email link** to the person's sign-in address: 15 minutes, single use, stored hashed in KV. For own-email accounts it's a normal way in. For managed accounts it's for first sign-in and recovery only, because managed accounts must use a passkey.
- **Sessions**: `__Host-kinmeet_session`, with only the hash in D1; 12 hours for managed accounts, 7 days for own-email helpers. Ending a session or a role takes effect **at once**, with no 15-minute lag.
- **Step-up**: a fresh passkey check within 5 minutes, for the same actions as in 5.2. Own-email accounts never have permissions that need it.
- The person record (`people`) is the one source for both the platform and mail. Creating a managed account creates `name@`.

```sql
CREATE TABLE people (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('managed','own_email')),
  oidc_sub TEXT UNIQUE,                  -- managed accounts while the bridge is in use
  call_name_ct BLOB NOT NULL,            -- standard tier (22)
  login_email_ct BLOB NOT NULL, login_email_bidx TEXT NOT NULL UNIQUE,   -- blind index for lookups
  mailbox_local TEXT UNIQUE,             -- 'test-organiser' for managed accounts only
  volunteer_id TEXT REFERENCES volunteer_records(id),   -- where the application's address came from
  status TEXT NOT NULL CHECK (status IN ('invited','active','suspended','closed')),
  created_at INTEGER NOT NULL, closed_at INTEGER, purpose TEXT NOT NULL DEFAULT 'accounts', delete_after INTEGER NOT NULL
) STRICT;
CREATE TABLE passkeys (id TEXT PRIMARY KEY, person_id TEXT NOT NULL REFERENCES people(id), public_key BLOB NOT NULL,
  sign_count INTEGER NOT NULL, prf INTEGER NOT NULL, nickname TEXT, created_at INTEGER NOT NULL, last_used_at INTEGER) STRICT;
CREATE TABLE role_assignments (id TEXT PRIMARY KEY, person_id TEXT NOT NULL REFERENCES people(id), role TEXT NOT NULL,
  group_id TEXT REFERENCES groups(id), starts_at INTEGER NOT NULL, ends_at INTEGER, granted_by TEXT NOT NULL,
  CHECK (role <> 'helper' OR group_id IS NOT NULL)) STRICT;
-- sessions: as in migration 0009, keyed to people.id once chunk 5 lands
```

Until chunk 5, a managed account signed in through mail gets its roles from mail, and own-email accounts and passkey sign-ins get theirs from `role_assignments`. A mail sign-in keeps the copyable mail roles in `role_assignments` while the person has no passkey (ADR-0016, "Link to mail"), so they are already there at the switch-over. Both go through the same `requirePermission`.

## 5.4 Roles and permissions

Already built, and unchanged in principle: routes check permission strings from `shared/auth/permissions.ts`, never role names (`requireActor` and `requirePermission` in `server/utils/auth/`). Group roles apply to their own group only. The forms permissions agreed for ADR-0011 are:

- `forms.create`, `forms.edit`, `forms.publish` (fresh), `forms.approve_second` (fresh)
- `submissions.read`, `submissions.move`, `submissions.decide`, `submissions.export` (fresh), `submissions.delete` (fresh)
- `safeguarding.hand_over`

The volunteer roles permissions ([ADR-0020](../adr/0020-volunteer-roles-in-d1.md)), both held by the secretary, are `volunteer_roles.edit` and `volunteer_roles.publish` (fresh).

`safeguarding.read` is for the lead and deputy only.

**Rule that ties accounts to roles:** a role is either _sensitive or frequent_ (it needs a managed account) or it's the **`helper`** role (own-email allowed). `helper` gives only: the group's upcoming meets and safety notes, their own training, and recording an incident or passing on a concern (they can add records but can't read other people's data). Code refuses to grant any other role to an own-email account, and a permission test checks every route against the table.

## 5.5 Invitations, suspension, leaving

- **Invitations** come from the secretary or a trustee: a managed account (which creates `name@` in mail today) or an own-email account (a sign-in link to the address from the application). Organiser roles still need a volunteer record at `ready` and a trustee approval (F4). When a helper starts helping regularly, they're moved to a managed account and the own-email account is closed.
- **Suspension** by the safeguarding lead: sessions deleted, roles paused, bot told. While the bridge is in use, the lead suspends in Kinmeet mail as well, because a suspension there takes up to 15 minutes to reach the platform.
- **Leaving** ends roles the same day, removes the Discord link and closes the account after 30 days. A managed mailbox follows the leaver rules in the address plan.
- **Break-glass**: the sealed offline record, as before ([18.5](18-operations-and-continuity.md#185-break-glass)).

## 5.6 Developer and agent access

Developers have no personal-data permission. Once the standard tier lands ([22](22-encryption-by-default.md)), database access without the Worker's master key shows only ciphertext, and sealed data is unreadable even to live code. Live deploys only from `live`, through Workers Builds.
