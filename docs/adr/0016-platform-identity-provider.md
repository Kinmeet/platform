# ADR-0016: The platform signs people in itself

- **Status:** Proposed
- **Date:** 15 December 2026
- **Author:** Sami Virtanen (Identity Engineer)
- **Reviewers:** Nadia Haddad (Security), Ezra Quinn (Privacy and Safeguarding), Robin Achterberg (Accessibility, for the sign-in pages), Theo Marsh (Tech Lead, last)
- **Related:** issue #229, build issues #230 to #234, plan sections 05 (identity and access), 08.3 and 08.5 (mail port, chunk 2), 22 (encryption), decisions D-19, D-45, D-47, D-49; ADR-0006 (email sending), ADR-0009 (NuxtHub), ADR-0012 (sign-in through Kinmeet mail, which this supersedes in stages); #165 (P4 role checks), #177 (roles through groups), #197 (AGPL-3.0)

## Context

Since ADR-0012 the platform signs people in through Kinmeet mail, the founder's mailflare fork running at `mail.kinmeet.org.uk`. That was quick to build, but it has known limits (plan 5.2, risk R13):

- **Own-email helpers can't sign in.** Kinmeet mail only signs in its own `name@` accounts, and the founder's account model (15 December) gives occasional helpers no Kinmeet address: they sign in with the email address from their application.
- **One point of trust and failure.** Whoever controls Kinmeet mail can grant platform roles, and if it is down nobody gets into admin.
- **Removal lags.** Ending someone's access reaches the platform only at the next 15-minute refresh.
- **Roles don't move with groups.** Roles are ticked per account in mail, while role inboxes move through access groups (#177).
- **Kinmeet mail is a bridge.** It is to be ported into the platform and retired (plan 08). Its passkeys use the RP ID `mail.kinmeet.org.uk`, so they can't be used on `kinmeet.org.uk` anyway.

The founder's rules for accounts (plan 5.1, 15 December):

- Anyone with frequent or sensitive access gets a **managed account**, `name@`, using their community name and never a legal name.
- Other helpers get an **own-email account**.
- There are no helper passes.
- The public never signs in.

General tools stay general, and Kinmeet's parts are a management layer on top (plan 08.3). The platform is becoming AGPL-3.0 (D-49, #197), so code from the fork can be copied once that lands. New tables use Drizzle through NuxtHub's `hub:db` (the founder, 15 December).

## Decision

The platform becomes the identity provider for Kinmeet. It holds one record per person, their passkeys, their roles and their groups, signs them in itself, and later signs in Kinmeet mail and other Kinmeet services through OpenID Connect. This is built in four steps (2a to 2d below). Until the switch-over, ADR-0012 sign-in keeps working beside it.

### People

`people` is the one record for a person who signs in, whatever tools they use:

- **Kind:** `managed` or `own_email`.
- **Personal fields, encrypted in the standard tier (plan 22):**
  - the community name;
  - the sign-in address, with a blind index (an HMAC) for lookups.
- **Mailbox:** managed accounts have `mailbox_local` (`matt` for `matt@`).
- **Link to mail:** `oidc_sub` points at the person's Kinmeet mail account while the bridge is in use. An actor signed in through mail is matched to their `people` row by this field.
- **Link to their application:** `volunteer_id`, once volunteer records exist.
- **Status:** `invited`, `active`, `suspended` or `closed`.
- **Retention (P3 row "accounts", D-47):** the row closes 30 days after the person leaves. It is then deleted by the daily job, with a retention test.

Fields the fork keeps on an account are **not** ported, because nothing in P3 needs them:

- phone, location, pronouns, "about", avatar and reports-to;
- mail preferences and per-app switches.

### Roles

- **Assignments.** `role_assignments` gives a person a P4 role, with:
  - an optional local-group scope;
  - start and end times;
  - who granted it.

  Ending an assignment, or suspending the person, ends their sessions at once.

- **Permissions.** Routes keep checking permission strings through `requirePermission`, never role names. Unscoped roles feed the same `permissionsFor()`.
- **Group scope.** The actor carries each grant as a role plus an optional group, so organisers, group safeguarding contacts and helpers act only in their own group (#231).
- **The `helper` role** is the only role an own-email account can hold. The code refuses to grant any other role to one (plan 5.4).
- **Roles through teams.** A role can also be granted to a team, such as the board or the central team. Joining or leaving the team then moves the role, as role inboxes already move. This is #177's request, built here instead of in mail.

### Groups

- **Kinds.** A group is either a **local group** (Leeds) or a **team** (board, central team, safeguarding).
- **Nesting.** Groups nest. For example, Leeds volunteers sit inside "all group volunteers". This uses the fork's `group_subgroups` and its loop checks.
- **Managers.** Members are either `member` or `manager`. Managers can add and remove members, but can't grant roles.
- **Access.** Groups and roles are the one access model for every tool: shared inboxes, drives and the calendar (plan 08.3). The fork's per-tool grant tables are redesigned onto them when each tool is ported.

### Signing in

- **Passkeys,** with RP ID `kinmeet.org.uk`, so the same passkey works on every Kinmeet subdomain.
  - Library: `@simplewebauthn/server` (D-19).
  - User verification is required.
  - PRF is requested at registration, for sealed data later (plan 22).
  - Managed accounts must use a passkey.
- **Email link** to the person's sign-in address:
  - It lasts 15 minutes, is single use, and is stored only as a hash.
  - It is rate limited per address using an HMAC of the address.
  - It is the normal way in for own-email helpers. For managed accounts it is only for first sign-in and recovery, after which they must enrol a passkey.
- **No passwords and no authenticator codes.** The fork's password, authenticator code and recovery code code is not ported: passkeys plus an email link cover every case in plan 5.3, with less to protect.
- **Sending the link.** The link is a fixed template under ADR-0006's rules, sent through a Cloudflare Email Service `send_email` binding restricted to one sender address. Onboarding `kinmeet.org.uk` for sending is a founder step. Until then the capture transport is used, and own-email sign-in works only on Previews in tests. Full mail sending is chunk 3.
- **Sessions.** One `sessions` table serves both mail-signed-in and platform-signed-in people.
  - Sessions last 12 hours for managed accounts and 7 days for own-email helpers.
  - The cookie (`__Host-kinmeet_session`) and the hash-only storage are unchanged.
  - Platform sessions are checked against `people` and `role_assignments` on every request, so there is no 15-minute lag.
- **Step-up** is unchanged in rule: a passkey within the last 5 minutes for fresh permissions. Platform-signed-in people confirm with their passkey on the platform, without the round trip to mail.

### The provider

The fork's OpenID Connect provider is moved in once #197 has merged. Its pure parts are copied nearly as they are:

- ES256 signing on Web Crypto;
- PKCE;
- exact and wildcard redirect matching;
- refresh rotation with reuse detection that ends the whole chain;
- `prompt=login` and `max_age`;
- discovery, JWKS, userinfo and revoke.

What changes in the port:

- **Access checks and roles in tokens** are rewritten onto `people` and `role_assignments`.
- **Managing apps** becomes a platform permission, instead of the fork's "primary admin".
- **New tests.** The fork has none for code exchange, refresh rotation or reuse detection against a database, so the port adds them.

Kinmeet mail then becomes a client of the platform. That change is on the mail side, and switching it on is the founder's step.

### Order

| Step | What                                                                                                                                                                                       | Issue      |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| 2a   | `people`, `role_assignments` and groups, with the admin pages to invite, suspend, close and grant roles. Mail-signed-in actors are matched by `oidc_sub`; their roles still come from mail | #230, #231 |
| 2b   | Passkeys and email-link sign-in on the platform; own-email helpers can sign in. Managed accounts may enrol a passkey on `kinmeet.org.uk`                                                   | #232       |
| 2c   | The provider moved in; Kinmeet mail signs in through the platform                                                                                                                          | #233       |
| 2d   | Directory by community name, roles and groups                                                                                                                                              | #234       |

**Switch-over.** Once 2b has shipped, managed accounts stop signing in to the platform through mail. Their roles come from `role_assignments`, and ADR-0012's client code is removed. The plan disagrees on when this happens:

- 08.5 puts it in chunk 2;
- 05.3 and D-45 put managed accounts in chunk 5.

**Decided by the founder (15 December 2026): at the end of chunk 2**, because that is what ends R13. Managed accounts re-enrol a passkey once.

## Options considered

| Option                                                                | For                                                                                                                                                                     | Against                                                                                                                                                                              |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The platform as identity provider, passkeys plus email link (chosen)  | Own-email helpers can sign in; one record and one access model for every tool; removal takes effect at once; ends R13; small surface (no passwords or codes to protect) | More security-critical code in the platform; managed accounts enrol a passkey once more; email-link sign-in depends on sending from `kinmeet.org.uk`                                 |
| Keep Kinmeet mail as provider and add own-email accounts there        | Less platform code now                                                                                                                                                  | Invests in the bridge that plan 08 retires; mail would hold helpers' personal addresses; R13 stays                                                                                   |
| Port the fork's sign-in whole, with passwords and authenticator codes | Closest to the fork; familiar to people already using mail                                                                                                              | Passwords and codes are more to protect and recover, and plan 5.3 needs neither                                                                                                      |
| `nuxt-auth-utils` (checked 15 December)                               | Maintained; WebAuthn helpers built in                                                                                                                                   | Sealed-cookie sessions with no server record, so suspension can't end a session at once (plan 5.5); no OpenID Connect provider; its WebAuthn wraps the same `@simplewebauthn/server` |

## Consequences

**Security**

- The platform holds credentials and signs tokens, so a flaw in it is now a flaw in every Kinmeet service that signs in through it.
- Every change here needs the Security Reviewer.
- ES256 signing keys live in D1, as in the fork. Whoever can read the database could sign tokens. Moving the private key into the standard tier (plan 22), or into a Worker secret, is part of #233's review.
- The email link is only as safe as the helper's own inbox. Because of that, own-email accounts never hold permissions that need a fresh passkey check.

**Safeguarding**

- Suspension by the safeguarding lead ends platform sessions at once.
- Once 2c lands, suspension also refuses the next mail refresh.
- `safeguarding.read` stays with the lead and deputy only, behind a fresh passkey.

**Privacy**

- New personal data: the community name and sign-in address of people who sign in. Both are encrypted in the standard tier.
- The audit log keeps an opaque person id, never an address.
- Helpers' own addresses follow the volunteer record's retention (D-47).
- The privacy notice gains the accounts row.

**People**

- Managed accounts enrol a passkey again once, because passkeys can't move between RP IDs.
- Own-email helpers get a sign-in link by email.
- The sign-in pages need the Accessibility Reviewer.

**Founder steps**

- Onboard `kinmeet.org.uk` for Email Service sending.
- Tell managed accounts to re-enrol a passkey at the switch-over (end of chunk 2).
- Point Kinmeet mail at the platform as its provider after 2c.

**What stays for later**

- Calls, the AI assistant and the other tools ported in chunks 3 to 5 reuse these people, roles and groups. They don't add their own.

## Sources

Checked on 15 December 2026:

- The mail fork (`Kinmeet/mailflare`, branch `nuxt`): `docs/oidc.md`, `server/lib/oidc/`, `server/lib/auth/webauthn/`, `server/lib/groups/`, `server/lib/directory/`, and the Drizzle schema in `server/db/schema/index.ts`.
- Cloudflare Email Service, [Send bindings](https://developers.cloudflare.com/email-service/configuration/send-bindings/): the `allowed_sender_addresses` restriction, and sending to any recipient once a domain is onboarded.
- W3C Web Authentication Level 3: RP ID scope (a registrable suffix of the origin) and the PRF extension.
- OpenID Connect Core 1.0; RFC 7636 (PKCE); RFC 9700 (OAuth 2.0 security best current practice: refresh token rotation and reuse detection).
