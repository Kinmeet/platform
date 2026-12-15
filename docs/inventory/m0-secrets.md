# M0 secrets inventory (15 December 2026)

Which secrets exist, by **name only**, compared with plan [14.6 Secrets and keys](../plan/14-security.md#146-secrets-and-keys) and the secrets table in [environments.md](../environments.md#secrets). No value was read, set, printed or asked for: the Workers secrets API returns names and types, never values. Resources are in [m0-resources.md](m0-resources.md), with the M0 exit status.

**How it was taken:** read-only `GET` calls to the Cloudflare API for the Kinmeet account (`0fa695ccf43f64b3eb9fae94520109b4`) on 15 December 2026, by the DevOps Engineer (#295): the secrets of each Worker, the bindings of the Preview base config, and the bindings of the latest deployment of the `main` Preview (staging). GitHub Actions secrets could not be listed (below).

## What is set

| Secret                 | Live (`platform`) | Preview base config | `main` Preview (staging) | Read by the code today                              |
| ---------------------- | ----------------- | ------------------- | ------------------------ | --------------------------------------------------- |
| `TURNSTILE_SECRET_KEY` | Set               | Set                 | Set                      | Yes (form routes)                                   |
| `RATE_LIMIT_HMAC_KEY`  | Set               | Set                 | Set                      | Yes (form routes)                                   |
| `EMAIL_LOG_HMAC_KEY`   | Set               | Set                 | Set                      | Required only; nothing reads it since #203          |
| `AUTH_SECRET`          | Set               | Set                 | Set                      | Yes (sign-in, ADR-0012)                             |
| `OIDC_CLIENT_SECRET`   | Set               | Set                 | Set                      | Yes (sign-in, ADR-0012)                             |
| `DATA_KEY`             | Set               | Set                 | Set                      | Yes (standard-tier encryption, ADR-0015)            |
| `BLIND_INDEX_KEY`      | Set               | Set                 | Set                      | Yes (blind indexes, ADR-0015)                       |
| `SAFEGUARDING_KEY`     | **Not set**       | **Not set**         | **Not set**              | Yes (interim store); routes answer `503` without it |

`kinmeet-mail` (the second system) has one secret, `CF_TOKEN`, a Cloudflare API token. The old `platform-live` and `platform-staging` Workers no longer exist, so they hold no secrets.

**GitHub Actions secrets:** listing them (`repos/Kinmeet/platform/actions/secrets`) was refused by the agent proxy (HTTP 403), so they are not checked here. The workflows name one: `REVIEWER_TOKEN` (the reviewer bot, [pr-reviews runbook](../runbooks/pr-reviews.md)). GitHub Actions holds no Cloudflare token ([deploys.md](../deploys.md)).

## Compared with plan 14.6

| 14.6 secret                         | Status                                                                                                                                                                                            |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TURNSTILE_SECRET_KEY`              | Matches, live and Previews                                                                                                                                                                        |
| `RATE_LIMIT_HMAC_KEY`               | Matches                                                                                                                                                                                           |
| `EMAIL_LOG_HMAC_KEY`                | Matches                                                                                                                                                                                           |
| `SUPPRESSION_HMAC_KEY`              | Not set. Not needed yet: nothing reads it until the mail work (M1-5)                                                                                                                              |
| `OIDC_CLIENT_SECRET`, `AUTH_SECRET` | Match. Not in live's `secrets.required`, so a deploy without them would succeed and the admin would answer `503` (audit INF-10)                                                                   |
| `DATA_KEY_V1`                       | **Name differs.** Set as `DATA_KEY`, as [environments.md](../environments.md#secrets) and ADR-0015 name it; the version is the `v1.` prefix of the value, and a rotation adds `DATA_KEY_PREVIOUS` |
| `BIDX_KEY`                          | **Name differs.** Set as `BLIND_INDEX_KEY`, as environments.md and ADR-0015 name it                                                                                                               |
| `REVIEWER_TOKEN`                    | Exists: the review verdict workflow posts with it. **Founder:** confirm its expiry                                                                                                                |
| `SAFEGUARDING_KEY`                  | Not set on live. As planned: the founder sets it only after agents' Cloudflare access is read-only (go-live condition 6, [safeguarding data rule](../../.claude/rules/safeguarding-data.md))      |
| `BOT_KEY_K1`, `BOT_KEY_K2`          | Not set. Not due until the bot API (M2a-5)                                                                                                                                                        |
| `BACKUP_PUBLIC_KEY`                 | Not set. A public variable, due with the backup job (M2c-4)                                                                                                                                       |
| `BANK_AIS_TOKEN`                    | Not set. Due at M3                                                                                                                                                                                |
| Cloudflare API tokens               | Not listable by name from here. The Workers Builds token is shared by `platform` and `kinmeet-mail` ([m0-resources.md](m0-resources.md#workers-builds)); `kinmeet-mail` also holds `CF_TOKEN`     |
| Recovery private key                | Paper, sealed; outside Cloudflare, not checked                                                                                                                                                    |

So every secret the code reads today is set on live and on Previews, except `SAFEGUARDING_KEY`, which waits for go-live condition 6 by design.

## Compared with environments.md

environments.md lists `TURNSTILE_SECRET_KEY`, `RATE_LIMIT_HMAC_KEY`, `EMAIL_LOG_HMAC_KEY`, `SAFEGUARDING_KEY`, `DATA_KEY` and `BLIND_INDEX_KEY`. All are set except `SAFEGUARDING_KEY`. Two things in it are out of date:

- Its secrets table leaves out `AUTH_SECRET` and `OIDC_CLIENT_SECRET`, which live and Previews need ([admin.md](../admin.md)).
- Its example commands still use `--env staging`. That environment is the old `platform-staging` Worker, which is gone. Previews of `platform` take `--env live --config wrangler.jsonc` with `wrangler preview base-config secret put` ([rotate runbook](../runbooks/rotate-secrets.md)). The tidy-up belongs with #199, which removes `env.staging`.

## Founder actions and questions

1. **Say when `REVIEWER_TOKEN` expires** (14.6: fine-grained, yearly). It exists, since the review verdict workflow posts with it.
2. **`SAFEGUARDING_KEY` on Previews.** The safeguarding data rule says staging and Preview keys are generated inside the Cloudflare runtime and never set with `wrangler secret`, and the hook allows key handling only on `platform-staging`, which no longer exists. So there is no agreed way to give Previews a key, and the safeguarding routes on staging answer `503`. Question for the Security Reviewer and the Head of Delivery.
3. **`CF_TOKEN` on `kinmeet-mail`:** confirm it is scoped to the Kinmeet account and to the one job the mail Worker needs (security rule: one job per token).
4. **Plan 14.6 names** `DATA_KEY_V1` and `BIDX_KEY`; the code and environments.md use `DATA_KEY` and `BLIND_INDEX_KEY`. Question for the Head of Delivery: update 14.6 to the names in use.
5. **Add `AUTH_SECRET` and `OIDC_CLIENT_SECRET` to live's `secrets.required`** (audit INF-10) through a reviewed pull request.
6. **The safeguarding key runbook** ([rotate-safeguarding-key.md](../runbooks/rotate-safeguarding-key.md)) predates two later facts: its Wrangler commands leave out `--config wrangler.jsonc` and suggest `--env staging`, and it gives Time Travel as 7 days, which is 30 days on Workers Paid (D-03). It is the founder's runbook, so it is not changed here. For the Security Reviewer to update with the founder.
