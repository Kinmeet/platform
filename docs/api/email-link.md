# Email-link routes

Signing in by email link, for own-email helpers only (#232, ADR-0016 "Signing in"). Managed accounts never sign in or recover by email link: they use a passkey, and an enrolment link given out of band. Both routes are a same-origin JSON `POST` under `/api/auth/email-link/`, answer `403` (`forbidden`) for another origin, `400` (`bad_request`) for a body that fails its zod schema, `503` (`unavailable`) when the database, the standard-tier keys or the rate-limit settings are missing, and `429` (`rate_limited`) when the per-network limit applies. Refusals are `{ ok: false, error: "<code>" }`; logs hold a code only, never an address, a link or a name.

| Route     | Body          | Does                                                                                                                                                                                                                                                                                                                         |
| --------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `request` | `{ address }` | Looks the person up by the blind index of the address. Only an own-email account that is invited or active is sent a link, and at most 3 an hour. Always answers `200 { ok: true }`, in at least 400 milliseconds, so nobody can tell whether the address has an account. `503` for every address when sending is not set up |
| `sign-in` | `{ token }`   | Uses the link once (`link_expired` if unknown, used or older than 15 minutes), refuses a managed, suspended or closed account (`cannot_sign_in`) and one with no role (`no_role`), and starts a 7-day `person:<id>` session with `amr` `["email"]` that never counts as a fresh passkey check. Returns `{ next }`            |

## The link and the message

- The link is `<site>/sign-in-link#<token>`. The token travels after `#`, which browsers never send to a server, so it can't reach a request log or a link preview. Opening the page uses nothing up; the person presses **Sign in**, and only that `POST` uses the link.
- `email_sign_in_links` keeps the token's SHA-256, the person's id and the times, nothing else. A row works for 15 minutes, is kept for an hour (it is also the count for the per-person limit) and is deleted by the daily job, or with the person.
- The message is one fixed template (`email.signInLink` in `i18n/locales/`), plain text, opening "Hello,". Nothing a visitor typed is put into it; it goes to the address held for the person.

## Sending

The `SIGN_IN_EMAIL` binding is a Cloudflare Email Service `send_email` binding, restricted in `wrangler.jsonc` to the one address in `SIGN_IN_EMAIL_FROM`. Without either, every request answers `503`. A send that fails after the answer is logged as `email_link_send_failed_<Cloudflare code>`. Sending works only once `kinmeet.org.uk` is onboarded for Email Sending, which is a founder step.
