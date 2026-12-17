# ADR-0012: Sign in through Kinmeet mail, not Cloudflare Access

- **Status:** Accepted (released to live by the founder in #189, 15 December 2026); superseded in stages by [ADR-0016](0016-platform-identity-provider.md)
- **Date:** 15 December 2026
- **Author:** Claude, for the founder
- **Reviewers:** Security Reviewer, Privacy and Safeguarding Reviewer, Tech Lead
- **Related:** issue #174, plan sections 05 (identity and access) and 14 (security), ADR-0010, #160 and #170 (the publish re-check), #165 (P4 role checks), the email addresses decision (15 December 2026)

## Context

Until now Cloudflare Access let people into `/admin`, and the Worker checked the Access token. That worked for one admin, but:

- Access has no idea of P4 roles, so every admin route trusted anyone Access let through. P4 role checks must exist before a second admin (#165).
- Sensitive actions need a fresh, strong check. Access cannot prove one: its app tokens are reissued from the global session without a new sign-in, so the plan fell back on a separate Access app with a 5-minute session (#160, #170), and a staging test of whether the MFA prompt really fires.
- Every volunteer now signs in only as their own `name@kinmeet.org.uk` (decided 15 December 2026). Those accounts live in Kinmeet mail, the founder's fork of mailflare. A second set of accounts in Access would mean two sign-ins, two places to remove someone, and Access seats.

Kinmeet mail is an OpenID Connect provider. Staff apps send people there to sign in, and it tells each app who they are and which roles they hold in that app. It only accepts a two-step sign-in (a passkey, or a password with a second factor), and records how someone signed in (`amr`). Its ID and access tokens last 15 minutes, and every refresh checks again that the account is enabled, its session still exists and the person still has a role. The founder runs the same arrangement elsewhere: the mail platform is the one place accounts and roles are managed, and the apps sign in through it.

## Decision

The platform signs people in through Kinmeet mail with OpenID Connect, keeps its own short session, and checks P4 permissions on every admin route. Cloudflare Access is no longer how people get in; staging may stay behind Access as an outer layer, which the app ignores.

- **Flow.** Authorisation code with PKCE (S256), state and nonce. The round trip's values travel in a sealed cookie (AES-256-GCM, key derived from `AUTH_SECRET` with HKDF), so nothing is stored before the provider answers. The client authenticates with its secret. The ID token's ES256 signature is checked against the provider's published keys, with issuer, audience, authorised party, expiry and nonce.
- **Who gets in.** A two-step sign-in (`amr` has `hwk` or `mfa`), an address at `OIDC_ADDRESS_DOMAIN`, and at least one P4 role the platform knows. Roles are granted in Kinmeet mail per app, using the P4 role ids.
- **Sessions.** A random cookie value (`__Host-kinmeet_session`, Secure, HttpOnly, SameSite=Lax); D1 holds only its SHA-256. 12 hours, for every admin role. Every 15 minutes a request refreshes with the provider; a refusal deletes the session at once. Only one request refreshes at a time, by compare-and-set on `checked_at`, because the provider ends the whole token chain if a refresh token is used twice. If the provider cannot be reached, the request fails closed (503) and the next request tries again.
- **Permissions.** Routes check permission strings (`shared/auth/permissions.ts`), never role names. `safeguarding.read` belongs to the safeguarding lead (and deputy) only.
- **Passkey re-check.** Publishing or opening a form, a second approval, exporting, deleting now and reading safeguarding need a passkey check within 5 minutes. The platform sends the browser back to Kinmeet mail with `prompt=login` (not `max_age=0` as well: Kinmeet mail keeps `max_age` after the sign-in, so every new sign-in looked too old and it looped, found on live 17 December 2026), and accepts the answer only if it is the same person, `amr` contains `hwk` (a passkey; a password and code are not enough) and `auth_time` is within 2 minutes. This replaces the separate publish Access app (#170).
- **Fail closed.** Missing issuer, client id, client secret, address domain or an `AUTH_SECRET` under 32 characters means every admin request gets 503.

## Options considered

| Option                                                                 | For                                                                                                                                                                                                                  | Against                                                                                                                                                                 |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign in through Kinmeet mail (chosen)                                  | One account per volunteer, managed in one place; passkeys and two-step already enforced there; roles per app; removal reaches the platform within 15 minutes; a real fresh check via `prompt=login`; no Access seats | Kinmeet mail becomes part of the platform's trust: someone who controls it can grant themselves roles. If it is down, nobody can sign in to admin                       |
| Keep Cloudflare Access, add a role table                               | No new code for sign-in                                                                                                                                                                                              | Two sets of accounts; Access cannot give a provable fresh check; seats; every organiser would need Access later                                                         |
| Passkeys in the platform itself (as in the founder's theatre platform) | No dependency on the mail platform                                                                                                                                                                                   | A second set of credentials to enrol, recover and remove for every volunteer; more security-critical code here; duplicates what Kinmeet mail already does               |
| `nuxt-auth-utils`                                                      | Maintained, small                                                                                                                                                                                                    | Its sessions are sealed cookies with no server-side record, so a suspension can't end one at once (plan 5.5); no generic OpenID Connect provider with refresh re-checks |

## Consequences

- **Security.** Kinmeet mail's admin is now as powerful as the platform's: whoever can tick roles there can reach admin data. Its admin accounts need passkeys, and changes to app roles should be reviewed like Access policy changes were. The safeguarding reader is limited by the platform's own role map as well as by the role granted there. Any change to sign-in still needs the Security Reviewer.
- **Safeguarding.** A safeguarding lead removed in Kinmeet mail loses access within 15 minutes, or at once if their sessions are signed out there. Opening safeguarding always needs a passkey in the last 5 minutes.
- **Privacy.** The `sessions` table holds the person's own `name@` address, the name they go by and their roles, for at most 12 hours. The audit log keeps an opaque id (`mail:<subject>`), never an address. No new kind of personal data: these are volunteers' work accounts.
- **Availability.** If Kinmeet mail is down, admin is unavailable. Public pages and forms are unaffected.
- **Not yet covered.** Group-scoped roles (an organiser of one local group) come with the portal (M2a). Moving a role with a role mailbox means granting app roles through Kinmeet mail's access groups, which needs a change in the mail platform. The audit log does not record sign-ins yet; adding the action needs a table rebuild, so it is left for a follow-up.
- **Setup (the founder).** Register one app per environment in Kinmeet mail (Admin, Apps) with its exact redirect URL (`<site>/api/auth/callback`) and the P4 role ids; set `OIDC_CLIENT_ID` in `wrangler.jsonc`, and the `OIDC_CLIENT_SECRET` and `AUTH_SECRET` secrets. Previews other than staging can't sign in, because each needs its own registered redirect URL. Removing the live "platform admin" Access application is an Access change for the founder, and can wait.
- **Later moves.** When the platform moves to `kinmeet.org.uk`, the redirect URLs change, and the Worker reaches Kinmeet mail on the same zone through its Custom Domain.

## Sources

Checked on 15 December 2026:

- The mail platform's own documentation, `docs/oidc.md` in the founder's mailflare fork: flow, scopes, token lifetimes, `amr`, `prompt=login` and `max_age`, refresh token rotation and reuse detection.
- OpenID Connect Core 1.0, sections 3.1.2.1 (`prompt`, `max_age`), 3.1.3.7 (ID token validation) and 2 (`amr`, `auth_time`). RFC 7636 (PKCE), RFC 8176 (`amr` values), RFC 7009 (revocation).
- MDN, `Set-Cookie`: the `__Host-` prefix.
