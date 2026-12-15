# 14 Security

[Back to the index](00-index.md)

## 14.1 What we protect, from whom

| Asset                                                 | Worst case                                         | Main threats                                                      |
| ----------------------------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------- |
| Safeguarding records and disclosures                  | A child's disclosure exposed                       | Compromised admin, malicious code on live, insider, server breach |
| Applicants', volunteers' and parents' contact details | Organisers or young people identified and targeted | Credential theft, injection, misconfigured access, scraping       |
| Organisers' and trustees' identities (firm rule 3)    | Harassment of community members                    | Data leaks in logs, PRs, public pages, email headers              |
| Shared account credentials (vault)                    | Loss of domain, bank or Discord                    | Phishing, vault compromise                                        |
| The site's integrity                                  | Defacement, phishing forms on our domain           | Supply chain, stolen deploy token, XSS                            |
| Availability                                          | Forms down during a round                          | Spam, abuse, platform outage                                      |

Assumptions: Cloudflare as a processor is trusted for infrastructure but not for content we can encrypt end to end (safeguarding, vault). Hostility toward the community is a realistic threat, so identifying data is minimised everywhere.

## 14.2 Controls by layer

```mermaid
flowchart TB
  E[Edge: Cloudflare WAF managed rules, bot fight off, TLS 1.2+, HSTS] --> A[Access over Previews only; production sign-in is in the app]
  A --> WK[Worker entry: body caps, method allow-list, host check]
  WK --> MW[Middleware: headers, Access JWT verify, session, same-origin check]
  MW --> RT[Route: requirePermission, Zod parse, bound SQL, audit-first for reads of sensitive data]
  RT --> DB[(D1 with triggers, STRICT, CHECKs)]
  RT --> ENC[Encryption by default, section 22]
```

## 14.3 Headers and browser rules

- CSP with a per-request nonce (ADR-0004): `default-src 'self'; script-src 'nonce-…' 'strict-dynamic'; style-src 'self' 'nonce-…'; img-src 'self' data:; connect-src 'self'; frame-src https://challenges.cloudflare.com` (form pages only); `frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'`.
- `Strict-Transport-Security` (on the real domain, then preload), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, `Permissions-Policy` denying camera, microphone, geolocation, payment and more (camera allowed on the expense form page only, for receipt photos, M3).
- Cookies `__Host-` prefix, `Secure`, `HttpOnly`, `SameSite=Lax`. State-changing requests require same-origin `Origin` header and JSON or form content types; no CORS.
- No `v-html` on admin or public text. Rendered blocks come from a safe structure.

## 14.4 Encryption levels

Replaced on 15 December 2026 by **encryption by default** ([22](22-encryption-by-default.md)). Every personal value is stored in the standard tier (AES-256-GCM envelope encryption in the Worker). Safeguarding and the vault are in the sealed tier (encrypted in the browser to named readers, with hybrid post-quantum key exchange). Only public data and metadata stay in the clear. The old level 2 (`FIELD_KEY` in the Worker) isn't built. The temporary exceptions are listed in [22.6](22-encryption-by-default.md#226-exceptions-until-migration).

## 14.5 Supply chain and code

- Dependencies pinned exactly; `bun install --frozen-lockfile`; new dependencies need an ADR line saying why an existing module or platform feature would not do (DP6). Renovate-style update PRs reviewed weekly.
- GitHub: protected `main` and `live` (rulesets JSON in project files), required reviews and checks, signed commits, secret scanning and push protection, Dependabot alerts, CodeQL.
- Reviews: every PR has a code review; PRs touching `server/safeguarding`, `server/vault`, crypto, auth, the CSP, the worker entry or migrations need a security review label and the founder's or security reviewer's approval.
- Claude Code hooks and repository rules block writing personal data, secrets or banned terms.

## 14.6 Secrets and keys

| Secret                                   | Where                                                | Set by                        | Rotation                                                                     |
| ---------------------------------------- | ---------------------------------------------------- | ----------------------------- | ---------------------------------------------------------------------------- |
| `TURNSTILE_SECRET_KEY`                   | Worker secret per environment                        | Team                          | Yearly or on suspicion                                                       |
| `RATE_LIMIT_HMAC_KEY`                    | Worker secret                                        | Team                          | Yearly                                                                       |
| `EMAIL_LOG_HMAC_KEY`                     | Worker secret                                        | Team                          | Never (would break matching); replace only with a migration                  |
| `SUPPRESSION_HMAC_KEY`                   | Worker secret                                        | Team                          | As above                                                                     |
| `OIDC_CLIENT_SECRET`, `AUTH_SECRET`      | Worker secrets (live and Previews)                   | Founder                       | Until chunk 5 retires OIDC; rotating `AUTH_SECRET` ends sign-ins in progress |
| `DATA_KEY_V1` (standard-tier master key) | Worker secret                                        | Founder on live, offline copy | Add V2, re-wrap data keys in a job, remove V1                                |
| `BIDX_KEY` (blind index)                 | Worker secret                                        | Founder on live               | Never without a re-index job                                                 |
| `REVIEWER_TOKEN`                         | GitHub Actions secret (reviewer bot)                 | Founder                       | Fine-grained, yearly                                                         |
| `SAFEGUARDING_KEY`                       | Worker secret, live only                             | Founder only, offline copy    | Destroyed at the M2c sunset                                                  |
| `BOT_KEY_K1`, `BOT_KEY_K2`               | Worker secrets                                       | Founder and team              | Two-key overlap                                                              |
| `BACKUP_PUBLIC_KEY`                      | Worker variable (public)                             | Founder; private key offline  | With the ceremony                                                            |
| `BANK_AIS_TOKEN`                         | Worker secret, M3                                    | Treasurer                     | 90-day consent                                                               |
| Cloudflare API tokens                    | GitHub environments and the agent team's environment | Founder                       | Least privilege; agents have no live D1/R2 data scope (D-39)                 |
| Recovery private key                     | Paper, sealed                                        | Independent trustee (D-17)    | On holder change                                                             |

No secret is ever in the repository, a PR, a log or project files. Staging uses separate, made-up values.

## 14.7 Abuse and spam

Turnstile on every public form (action = slug), per-form and global rate limits keyed by HMAC of the form slug and a coarse bucket (never the IP stored), body size caps, honeypot field, and a "pause this form" switch for admins.

## 14.8 Monitoring without tracking

Workers logs for errors only, as codes and ids; invocation logs, traces and Logpush stay off. A daily health job writes a summary (failed outbox items, retention run result, backup result, Turnstile failure rate) to the admin health screen and emails the developer role a code-only digest.

## 14.9 Outside review

Before M2c holds real data: a paid outside security review of safeguarding, vault, auth and backups (D-31 budget). Before M1 go-live: an internal review against this section and the OWASP ASVS level 2 checklist, recorded in the repository.
