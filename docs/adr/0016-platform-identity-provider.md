# ADR-0016: The platform signs people in itself

- **Status:** Proposed
- **Date:** 15 December 2026
- **Author:** Sami Virtanen (Identity Engineer)
- **Reviewers:** Nadia Haddad (Security), Ezra Quinn (Privacy and Safeguarding), Robin Achterberg (Accessibility, for the sign-in pages), Theo Marsh (Tech Lead, last)
- **Related:** issue #229, build issues #230 to #234; plan sections 05 (identity and access), 08.3 and 08.5 (mail port, chunk 2), 18.5 (break-glass), 22 (encryption); decisions D-19, D-45, D-47, D-49, F4; ADR-0006 (email sending), ADR-0009 (NuxtHub), ADR-0012 (sign-in through Kinmeet mail, which this supersedes in stages), ADR-0014 (hostnames), ADR-0015 (standard-tier encryption, #238), ADR-0017 (Drizzle schemas, #263); #165 (P4 role checks), #177 (roles through groups), #197 (AGPL-3.0), #228 (audit log without rebuilds)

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

General tools stay general, and Kinmeet's parts are a management layer on top (plan 08.3). The platform is becoming AGPL-3.0 (D-49, #197), so code from the fork can be copied once that lands. New tables use Drizzle through NuxtHub's `hub:db` (the founder, 15 December; ADR-0017, #263).

## Decision

The platform becomes the identity provider for Kinmeet. It holds one record per person, their passkeys, their roles and their groups, signs them in itself, and later signs in Kinmeet mail and other Kinmeet services through OpenID Connect. This is built in four steps (2a to 2d below). Until the switch-over, ADR-0012 sign-in keeps working beside it.

### People

`people` is the one record for a person who signs in, whatever tools they use:

- **Kind:** `managed` or `own_email`.
- **Personal fields, sealed in the standard tier (ADR-0015, plan 22):**
  - the community name;
  - the sign-in address, with a blind index (an HMAC) for lookups.
- **Mailbox:** managed accounts have `mailbox_local` (`sample` for `sample@`).
- **Link to mail:** `oidc_sub` points at the person's Kinmeet mail account while the bridge is in use. An actor signed in through mail is matched to their `people` row by this field. **Since 17 December 2026 (the founder), every new mail sign-in keeps a People record in step** (`server/utils/auth/mail-person.ts`): it uses the linked person, or links the managed account with the address mail vouched for (no link and no passkey yet), or, if nobody has that address, makes a managed account for it, already linked. The sign-in counts as the person's sign-in. While the person has no platform passkey, the mail roles the platform may copy (`central_team` and `developer`) are kept in step, as the mail account: granted when mail gives them, ended when mail stops giving them. Grants made on the platform are never touched, and roles that need a second person, a board approval (F4) or a local group are never copied. Each change is audited (`invite_person`, `link_mail_account`, `grant_role`, `end_role`) as `mail:<sub>`, and a failure never stops the sign-in. A mail session that started before this change still uses the switch-over fallback: the first time someone signs in through mail and sets up their passkey at the switch-over, a fresh two-step mail sign-in is linked to the managed account whose sign-in address is the one Kinmeet mail vouched for, if that account has no link and no passkey yet. The link is audited (`link_mail_account`). With no such account, someone who can add people is pointed to the People page to add their own, which is how the first admin gets in (16 December 2026). This trusts that whoever holds a Kinmeet mailbox owns the managed account with that sign-in address, as email-link sign-in already does, so close the person's account before their mailbox is retired or given to someone else ([runbook](../runbooks/retire-mailbox.md)). It is set to null for everyone at the switch-over, and the column is dropped when the bridge is retired (chunk 6).
- **Link to their application:** `volunteer_id`, once volunteer records exist.
- **Status:** `invited`, `active`, `suspended` or `closed`.
- **Purpose:** `accounts` (the P3 row), with `delete_after` set on insert (see Retention).

Fields the fork keeps on an account are **not** ported, because nothing in P3 needs them:

- phone, location, pronouns, "about", avatar and reports-to;
- mail preferences and per-app switches.

### Roles

- **Assignments.** `role_assignments` gives a person a P4 role, with:
  - an optional local-group scope;
  - start and end times;
  - who granted it, as an opaque person id (or `mail:<sub>` for a role a mail sign-in copied, see "Link to mail").

  Ending an assignment, or suspending the person, ends their sessions' roles at once.

- **Permissions.** Routes keep checking permission strings through `requirePermission`, never role names. Unscoped roles feed the same `permissionsFor()`.
- **Group scope.** The actor carries each grant as a role plus an optional group, so organisers, group safeguarding contacts and helpers act only in their own group (#231). `helper` always carries a local-group scope, enforced in code and by a database check.
- **The `helper` role** is the only role an own-email account can hold (plan 5.4). This is enforced on the **effective** roles, including those that come through teams and nested groups, not only on direct grants.
- **Roles through teams.** A role can also be granted to a team, such as the board or the central team, so that joining or leaving the team moves the role, as role inboxes already move (#177, built here instead of in mail). **Adding someone to a team that carries roles is a role grant**: it needs the same permission, fresh passkey, F4 checks and audit entry as granting each of those roles directly. A group manager can add members only to teams that carry no roles. An own-email account can't join a team that carries any role other than `helper`. `safeguarding_lead` can be held as a team role only by the safeguarding team.

### Who may do what

New permission strings, added to `shared/auth/permissions.ts` as a P4 change with the Security Reviewer (after #165 lands). Every action writes an audit entry by opaque id, never an address or name; this waits for the audit log to take new actions without a table rebuild (#228).

| Permission       | Held by (P4)                                         | Fresh passkey | Notes                                                                                                                              |
| ---------------- | ---------------------------------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `people.invite`  | secretary, trustee                                   | No            | Creates an `invited` person. Organiser roles also need a volunteer record at `ready` and a trustee approval (F4)                   |
| `people.suspend` | safeguarding lead; for the lead or deputy, see below | Yes           | Ends sessions at once (plan 5.5)                                                                                                   |
| `people.close`   | secretary, trustee                                   | Yes           | Ends roles the same day; deleted 30 days later                                                                                     |
| `roles.grant`    | secretary, trustee                                   | Yes           | Also covers ending a role, and adding to or removing from a team that carries roles                                                |
| `groups.manage`  | secretary, central team                              | No            | Creates and nests groups; adds members to groups and teams that carry no roles. Group managers can do the same for their own group |
| `passkeys.reset` | secretary, trustee                                   | Yes           | Issues an enrolment link (below)                                                                                                   |

**One exception, while the mail bridge runs:** a mail sign-in grants and ends `central_team` and `developer` for the person, as `mail:<sub>` and without `roles.grant`, only while they have no platform passkey, to match what Kinmeet mail gives them ("Link to mail", the founder, 17 December 2026).

**Two people for the most sensitive accounts.** Granting or ending `safeguarding_lead`, resetting the passkeys of the lead or deputy, or suspending one of them, needs two people: one requests and a different person confirms, each with a fresh passkey. The two are a trustee and the other of the lead and deputy. **Suspending the lead or the deputy** is requested by a trustee and confirmed by the other of the two; for that case only, a trustee may request and the deputy (or lead) may confirm, even though neither otherwise holds `people.suspend`. Nobody acts on their own suspension, and a permission test covers suspending the lead, including a denied case for one person alone. Until there are two people who can do that (the founder holds every role today, P4 phase 1 exception), these actions use the break-glass record (18.5).

### Signing in

- **Passkeys,** with RP ID `kinmeet.org.uk` on live.
  - Library: `@simplewebauthn/server` (D-19).
  - User verification is required.
  - The server checks `expectedOrigin` against an **exact list of live origins** (`https://kinmeet.org.uk`, and others only as reviewed live services join), never "any subdomain".
  - Staging and Previews use their own RP ID (`preview.kinmeet.org.uk`), so a staging passkey never works on live.
  - Managed accounts must use a passkey.
- **PRF is not relied on yet.** WebAuthn lets any page under `kinmeet.org.uk`, including a Preview running unreviewed branch code, ask for an assertion for the live RP ID. A server origin check stops it signing in, but a PRF output goes to the page's own script. So PRF is requested at registration (so it is ready, plan 22) but **must not unlock sealed data** while unreviewed code is served under `kinmeet.org.uk`. Moving Previews to their own registrable domain changes ADR-0014, so it goes to the Head of Delivery as a question before M2c, not decided here.
- **Email link, for own-email helpers only:**
  - It lasts 15 minutes, is single use, and only its hash is kept, in D1 (`email_sign_in_links`), not KV. **Amended in #333:** KV is eventually consistent, so it can't guarantee single use: two clicks, or a link preview and the person, could both sign in. In D1 one statement checks the link and deletes its row, so a used link leaves nothing behind.
  - The per-address limit counts the same rows: at most 3 links an hour per person, checked and written in one conditional `INSERT … SELECT … WHERE`, as ADR-0006 does for its per-inbox limit. An unused row is kept for that hour as the count.
  - The request **always gives the same response and status, in a similar time**, whether or not the address has an account, so nobody can find out who helps Kinmeet. Rate limiting is keyed by the address HMAC and gives that same response when it applies. A test checks both.
  - Own-email accounts never hold a permission that needs a fresh passkey, because the link is only as safe as the helper's own inbox.
- **Managed accounts never sign in or recover by email link.** Their sign-in address is their own `name@` inbox, which they open through the platform, so a link would go round in a circle, and it would let anyone who controls the mailbox replace a passkey. Instead:
  - **First enrolment and recovery** use a one-time enrolment link issued by someone with `passkeys.reset`, who confirms with their own fresh passkey and gives the link to the person **out of band** (in person, by phone or on Discord), never by email. It lasts 24 hours at most, is single use, is stored hashed with a deletion date, and is audited.
  - **Recovery revokes** all the person's existing passkeys and sessions, and the person sees a notice the next time they sign in.
  - **At the switch-over,** a managed account still signed in through Kinmeet mail (two-step, within the last 5 minutes) may enrol its platform passkey from that session, so nobody needs a link to move across. This works only while the person has no platform passkey, and the route closes at the switch-over.
  - **The founder's and the lead's own recovery** follows the two-people rule above; until there are two people, the break-glass record (18.5).
- **No passwords and no authenticator codes.** The fork's password, authenticator code and recovery code code is not ported.
- **Sending the link.** The own-email link is a fixed template under ADR-0006's rules, sent through a Cloudflare Email Service `send_email` binding restricted to one sender address. Only live has the binding; local runs, tests, Previews and staging use the capture transport, which keeps nothing and logs the template id only (#333). Onboarding `kinmeet.org.uk` for sending is a founder step; until then a live send fails and is logged as a code. Full mail sending is chunk 3.
- **Sessions.** One `sessions` table serves both mail-signed-in and platform-signed-in people.
  - Sessions last 12 hours for managed accounts and 7 days for own-email helpers.
  - The cookie (`__Host-kinmeet_session`) and the hash-only storage are unchanged.
  - Platform sessions are checked against `people` and `role_assignments` on every request, so there is no 15-minute lag.
- **Step-up** is unchanged in rule: a passkey within the last 5 minutes for fresh permissions. Platform-signed-in people confirm with their passkey on the platform, without the round trip to mail. Since #377 they do it in a small modal on the page that needs it (`AdminPasskeyCheck`, mounted once in `app.vue`, and `withPasskeyCheck` in `app/composables/usePasskeyCheck.ts`): the refused action opens it and is tried once more after the re-check. A refused request did nothing, so that second try is the first that counts. `/passkey/confirm` stays for links and for pages without JavaScript, and a Kinmeet mail session is offered the confirm-through-mail link instead.

### The provider

The fork's OpenID Connect provider is moved in once #197 has merged. Its pure parts are copied nearly as they are:

- ES256 signing on Web Crypto;
- PKCE;
- refresh rotation with reuse detection that ends the whole chain;
- `prompt=login` and `max_age`;
- discovery, JWKS, userinfo and revoke.

What changes in the port:

- **Exact redirect matching only.** The fork's wildcard redirect URLs are not ported (RFC 9700 section 2.1 requires exact string matching). Each client registers its redirect URLs exactly, so Previews other than staging can't be clients of the provider, as ADR-0012 already accepts for the client side. A test refuses near-miss and wildcard-shaped URLs.
- **The signing key is never stored in clear.** The ES256 private key is stored sealed in the standard tier (ADR-0015); only public keys are stored in clear and published in the JWKS by `kid`, which is how keys rotate. Agents never handle the live key.
- **Access checks and roles in tokens** are rewritten onto `people` and `role_assignments`. The `sub` is the person's id.
- **Managing apps** becomes a platform permission, instead of the fork's "primary admin".
- **New tests.** The fork has none for code exchange, refresh rotation or reuse detection against a database, so the port adds them.

Kinmeet mail then becomes a client of the platform. That change is on the mail side, and switching it on is the founder's step.

### Retention (P3 row "accounts", D-47)

Every row has a deletion date from the start, and each table has a retention test.

| What                                | Kept until                                                                                                                                          |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `people`, invited                   | 30 days after the invitation, if never accepted                                                                                                     |
| `people`, active or suspended       | 13 months after the last sign-in: 12 months idle, then the 30 days a closed account is kept. A suspension doesn't move the date on                  |
| `people`, closed                    | 30 days after closing                                                                                                                               |
| Passkeys                            | Deleted when revoked, and with the person                                                                                                           |
| `role_assignments`                  | Kept as the person's role history while they exist; deleted with them. `granted_by` is an opaque id                                                 |
| Group memberships                   | Deleted when removed, and with the person                                                                                                           |
| Sessions                            | 12 hours (managed) or 7 days (own-email), then deleted by the daily job                                                                             |
| Own-email sign-in link hashes       | Usable for 15 minutes; deleted when used, otherwise kept as the rate-limit count (next row). In D1, not KV (#333)                                   |
| Rate-limit counts for link requests | Unused link rows, 1 hour, per person found by the address's blind index; then deleted by the next request or the daily job (about 25 hours at most) |
| Managed enrolment links             | 24 hours, then deleted by the daily job                                                                                                             |
| Provider codes and refresh tokens   | Codes 60 seconds; refresh tokens no longer than the session they came from; both purged daily                                                       |

**Own-email addresses.** The sealed address in `people` is the account's copy; the volunteer record keeps its own under its own P3 rule (D-47). Closing the account deletes the `people` copy 30 days later. If the volunteer record is deleted first, the account linked to it is closed the same day, so the `people` copy never outlives the record it came from.

### Order

| Step | What                                                                                                                                                                                       | Issue      |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| 2a   | `people`, `role_assignments` and groups, with the admin pages to invite, suspend, close and grant roles. Mail-signed-in actors are matched by `oidc_sub`; their roles still come from mail | #230, #231 |
| 2b   | Passkeys and sign-in on the platform; own-email helpers can sign in by link; managed accounts enrol a passkey on `kinmeet.org.uk`                                                          | #232       |
| 2c   | The provider moved in; Kinmeet mail signs in through the platform                                                                                                                          | #233       |
| 2d   | Directory by community name, roles and groups                                                                                                                                              | #234       |

**Switch-over.** Once 2b has shipped, managed accounts stop signing in to the platform through mail. Their roles come from `role_assignments`, and ADR-0012's client code is removed. The plan disagreed on when this happens (08.5 put it in chunk 2; 05.3 and D-45 put managed accounts in chunk 5). **Decided by the founder (15 December 2026): at the end of chunk 2**, because that is what ends R13. Managed accounts enrol a platform passkey once, from their mail session.

## Options considered

| Option                                                                       | For                                                                                                                                                                     | Against                                                                                                                                                                              |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The platform as identity provider, passkeys plus a link for helpers (chosen) | Own-email helpers can sign in; one record and one access model for every tool; removal takes effect at once; ends R13; small surface (no passwords or codes to protect) | More security-critical code in the platform; managed accounts enrol a passkey once more; helper sign-in depends on sending from `kinmeet.org.uk`                                     |
| Keep Kinmeet mail as provider and add own-email accounts there               | Less platform code now                                                                                                                                                  | Invests in the bridge that plan 08 retires; mail would hold helpers' personal addresses; R13 stays                                                                                   |
| Port the fork's sign-in whole, with passwords and authenticator codes        | Closest to the fork; familiar to people already using mail                                                                                                              | Passwords and codes are more to protect and recover, and plan 5.3 needs neither                                                                                                      |
| `nuxt-auth-utils` (checked 15 December)                                      | Maintained; WebAuthn helpers built in                                                                                                                                   | Sealed-cookie sessions with no server record, so suspension can't end a session at once (plan 5.5); no OpenID Connect provider; its WebAuthn wraps the same `@simplewebauthn/server` |

## Consequences

**Security**

- The platform holds credentials and signs tokens, so a flaw in it is now a flaw in every Kinmeet service that signs in through it. Every change here needs the Security Reviewer.
- Managed accounts have no path that replaces a passkey without another person's fresh passkey.
- PRF waits for Previews to leave `kinmeet.org.uk` (a question for the Head of Delivery).

**Safeguarding**

- Suspension by the safeguarding lead ends platform sessions at once. Once 2c lands, it also refuses the next mail refresh.
- `safeguarding.read` stays with the lead and deputy only, behind a fresh passkey, and the lead's role can't be granted, reset or suspended by one person alone.

**Privacy**

- New personal data: the community name and sign-in address of people who sign in. Both are sealed in the standard tier.
- The audit log keeps an opaque person id, never an address.
- The link request never reveals whether an address belongs to a helper.
- The privacy notice gains the accounts row.

**People**

- Managed accounts enrol a passkey again once, from their mail session at the switch-over.
- Own-email helpers get a sign-in link by email.
- The sign-in pages need the Accessibility Reviewer: an expired or used link leads straight to a way to get a new one, and the end of a session doesn't lose work.

**Founder steps**

- Onboard `kinmeet.org.uk` for Email Service sending.
- Point Kinmeet mail at the platform as its provider after 2c.
- Decide (through the Head of Delivery) whether Previews move to their own registrable domain before PRF is used.

**What stays for later**

- Calls, the AI assistant and the other tools ported in chunks 3 to 5 reuse these people, roles and groups. They don't add their own.

## Sources

Checked on 15 December 2026:

- The mail fork (`Kinmeet/mailflare`, branch `nuxt`): `docs/oidc.md`, `server/lib/oidc/`, `server/lib/auth/webauthn/`, `server/lib/groups/`, `server/lib/directory/`, and the Drizzle schema in `server/db/schema/index.ts`.
- Cloudflare Email Service, [Send bindings](https://developers.cloudflare.com/email-service/configuration/send-bindings/): the `allowed_sender_addresses` restriction, and sending to any recipient once a domain is onboarded.
- W3C Web Authentication Level 3: RP ID scope (a registrable suffix of the origin), origin checks, and the PRF extension.
- OpenID Connect Core 1.0; RFC 7636 (PKCE); RFC 9700 (OAuth 2.0 security best current practice: section 2.1, exact redirect URI matching; section 4.14, refresh token rotation and reuse detection).
