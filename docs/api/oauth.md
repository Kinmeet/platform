# The sign-in provider's endpoints

The platform is an OpenID Connect provider for Kinmeet's own apps, such as Kinmeet mail ([ADR-0016](../adr/0016-platform-identity-provider.md), #233). The core is in `server/identity/provider/`; the routes are in `server/routes/`.

## Endpoints

The issuer is the environment's own site origin (`SITE_ORIGIN`, checked against the request), for example `https://kinmeet.org.uk` on live and `https://preview.kinmeet.org.uk` on staging. A request to any other host answers `503`.

| Path                                | Method          | What it does                                                                                                                                           | Caching and CORS                   |
| ----------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| `/.well-known/openid-configuration` | GET             | Discovery                                                                                                                                              | `public, max-age=300`; any origin  |
| `/oauth/jwks`                       | GET             | Public ES256 keys (`application/jwk-set+json`). Makes the first key on first use                                                                       | `public, max-age=300`; any origin  |
| `/oauth/authorize`                  | GET             | Code flow with PKCE (S256) only. Always answers with a redirect                                                                                        | `no-store`                         |
| `/oauth/token`                      | POST, OPTIONS   | `authorization_code` and `refresh_token` grants. Form body only. `client_secret_basic`, `client_secret_post`, or none (public)                         | `no-store`; any origin, no cookies |
| `/oauth/userinfo`                   | GET, POST, OPT. | Who the bearer token is for, with roles read now                                                                                                       | `no-store`; any origin, no cookies |
| `/oauth/revoke`                     | POST, OPTIONS   | Ends a refresh token's whole family (RFC 7009), only for the client it was issued to. Unknown or other clients' tokens answer `200` and change nothing | `no-store`; any origin, no cookies |
| `/oauth/blocked`                    | page            | Where a sign-in that can't go ahead stops. Never redirects to the app                                                                                  | not indexed                        |

None of these is under the admin guard, so its same-origin rule doesn't apply. The token, revocation and UserInfo endpoints read no cookie; they answer `Access-Control-Allow-Origin: *`, which never lets a browser send credentials. The strict security headers stay on every answer.

## The authorisation endpoint

- An unknown client, a client or redirect URL sent twice, or a redirect URL the client did not register, goes to `/oauth/blocked`. Nothing is sent to the address the request named.
- Every other error goes back to the registered redirect URL with `error`, `state` and `iss` (RFC 9207).
- Signed out: to `/sign-in?next=<this request>`. `safeNext` accepts `/oauth/authorize?…` with a query as `URLSearchParams` writes it, up to 2,048 characters, so both passkey and Kinmeet mail sign-in come back here.
- `prompt=login`, or a sign-in older than `max_age`: someone with a platform session confirms with their passkey (`/passkey/confirm`, which sets `auth_time` again) and keeps their session; anyone else signs in again. Either way they come back without `prompt` and `max_age`, so it can't loop. The ID token's `auth_time` shows when they last proved who they are.
- The sign-in page always shows for a `next` back to this endpoint, even to someone already signed in, so a fresh sign-in or a switch of account (from `/oauth/blocked`) is never skipped. Only an admin `next` is sent straight on (`server/middleware/15.signed-in-sign-in.ts`).
- `prompt=none` never shows a page: `login_required` or `access_denied` go back to the client.
- The answer is a redirect reached by following a link, never a form submission, so the policy's `form-action 'self'` does not apply to the client's address and is not loosened.

## Who may use an app

A client may name P4 roles and groups (migration 0021). Someone may use it if it names neither, or if they hold one of its roles (in any group), or are in one of its groups or a group nested inside it. This is checked when a code is issued, when it is exchanged, on every refresh and in UserInfo. Anyone else sees the blocked page.

## Registered apps in the admin

`/admin/apps` and `/api/admin/apps` need the `apps.manage` permission (the chair). Every change (registering, the redirect URIs, who may use it, switching it on or off, replacing its secret, removing it) also needs a passkey check in the last 30 minutes. A new app is registered switched off, so who may use it can be set before anyone signs in. Each is written to the audit log against `oidc_clients` with the client's row id, in the same D1 batch as the change, so a refused entry undoes the change.

| Route                                | What it does                                                                                                                                           |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/admin/apps`                | Every app (no secrets, only their first 10 characters), and the groups to choose from                                                                  |
| `POST /api/admin/apps`               | `{ name, redirectUris, confidential, allowedRoles, allowedGroups }`. The secret, once only                                                             |
| `POST /api/admin/apps/:id/rotate`    | A new secret, once only. The old one stops working at once                                                                                             |
| `POST /api/admin/apps/:id/remove`    | Removes the app, its codes and its refresh tokens                                                                                                      |
| `POST /api/admin/apps/:id/redirects` | `{ redirectUris }`: the whole list, 1 to 10. A code issued to a removed URI can't be exchanged                                                         |
| `POST /api/admin/apps/:id/access`    | `{ allowedRoles, allowedGroups }`. Checked again at every refresh and in UserInfo                                                                      |
| `POST /api/admin/apps/:id/switch`    | `{ on }`. Switching off refuses new sign-ins and ends its codes and refresh tokens in the same batch, so switching on again brings no old session back |
| `GET /api/admin/apps/:id/changes`    | The app's last 20 audit actions and when; never who made them. `apps.manage` only                                                                      |

Redirect URLs are exact https URLs, written as `new URL()` writes them. Wildcards and plain http are refused (RFC 9700 section 2.1), so only staging and live can be clients' addresses, not each Preview.

## Secrets

The provider needs no new secret. Its ES256 private keys are stored sealed with `DATA_KEY` (ADR-0015), and `BLIND_INDEX_KEY` is needed for the identity store, as for passkey sign-in. Without either, the endpoints answer `503` and sign nothing. Rotating `DATA_KEY` must re-seal `oidc_signing_keys.private_jwk_sealed` like every other sealed column.
