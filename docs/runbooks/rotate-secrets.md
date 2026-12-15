# Rotate a secret

- **Who may do this:** the founder, or another Cloudflare account admin under P7. Live values, `DATA_KEY`, `BLIND_INDEX_KEY` and anything in the sealed record are the founder's. The safeguarding keys are **founder only** and follow [their own runbook](rotate-safeguarding-key.md). No agent reads, sets or is ever shown a secret value.
- **Access needed:** Wrangler signed in to the Kinmeet Cloudflare account with Workers edit; for Turnstile, the dashboard; for `REVIEWER_TOKEN`, GitHub admin on `Kinmeet/platform`. Never a value in a chat, issue, pull request or document.
- **Time needed:** 10 minutes per secret
- **Last tested:** not yet. Written 15 December 2026 (#295). Try each step on Previews first.

Background: plan [14.6 Secrets and keys](../plan/14-security.md#146-secrets-and-keys) (what each secret is and how often it rotates) and [environments.md](../environments.md#secrets) (how each value is made). What is set today is in the [secrets inventory](../inventory/m0-secrets.md).

## When to use this

- On the schedule in 14.6 (for example yearly for `TURNSTILE_SECRET_KEY` and `RATE_LIMIT_HMAC_KEY`).
- At once if a value may have been seen by anyone who should not have it, if the sealed record was opened, or when someone who held a value leaves their role. A value that may have leaked is also a suspected breach: tell the founder and the Security Reviewer and follow P8.

## Before you start

- **Know where the secret lives.** Live is the production of the `platform` Worker. Previews, staging included, take their secrets from the **Preview base config**. Cloudflare applies a change to the base config **only to Previews created after it**; existing Previews keep their old value until they are set one by one ([Previews, configuration](https://developers.cloudflare.com/workers/previews/configuration/)). Staging is the Preview called `main`.
- **Every hand-run Wrangler command passes `--config wrangler.jsonc`**, and names `--env live`, the environment of the `platform` Worker and its Previews. Never use `--env staging`: that is the old `platform-staging` Worker, which is gone (#199).
- **Keep values off the screen.** Generate a value straight into the command through a pipe, or paste it at Wrangler's hidden prompt. Never `echo` a value, put it on a command line, or keep it in shell history.
- **Rolling back brings old values back.** Changing a secret creates a new Worker version, and older versions keep the values they had. Read the secrets warning in the [rollback runbook](rollback.md) before any rollback after a rotation.

## Steps: a generated secret (the general pattern)

For a secret that is a random value (`openssl rand -base64 32`, as [environments.md](../environments.md#secrets) says), do live and Previews with **different** values:

1. **Live:**

   ```sh
   openssl rand -base64 32 | bunx wrangler secret put <NAME> --env live --config wrangler.jsonc
   ```

   This deploys a new version of live straight away.

2. **New Previews** (the base config):

   ```sh
   openssl rand -base64 32 | bunx wrangler preview base-config secret put <NAME> --env live --config wrangler.jsonc
   ```

3. **Staging** (the existing `main` Preview), and any other open Preview that must keep working:

   ```sh
   openssl rand -base64 32 | bunx wrangler preview secret put <NAME> --name main --env live --config wrangler.jsonc
   ```

## Each secret

| Secret                                       | How to rotate                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | What users notice                                                                                                  |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `TURNSTILE_SECRET_KEY`                       | In the dashboard, **Turnstile**, open the environment's own widget (`kinmeet-live` or `kinmeet-preview`), then **Settings**, **Rotate Secret Key**. Paste the new secret at Wrangler's hidden prompt: `bunx wrangler secret put TURNSTILE_SECRET_KEY --env live --config wrangler.jsonc` (for Previews, the `preview base-config secret put` and `preview secret put --name main` forms above). Old and new both work for two hours ([Turnstile, rotate secret key](https://developers.cloudflare.com/turnstile/troubleshooting/rotate-secret-key/)), so finish within that time. | Nothing, if done within the two hours. After that, forms on a Preview still holding the old value fail their check |
| `RATE_LIMIT_HMAC_KEY`                        | General pattern                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Rate-limit counts start again                                                                                      |
| `EMAIL_LOG_HMAC_KEY`, `SUPPRESSION_HMAC_KEY` | **Don't rotate** (14.6): stored hashes would stop matching. Replace only with a reviewed migration. `SUPPRESSION_HMAC_KEY` is not set yet (mail work)                                                                                                                                                                                                                                                                                                                                                                                                                             | -                                                                                                                  |
| `AUTH_SECRET`                                | General pattern (at least 32 random characters, [admin.md](../admin.md))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Everyone signed in is signed out and must sign in again                                                            |
| `OIDC_CLIENT_SECRET`                         | Issued by Kinmeet mail (Admin, Apps) for that environment's client, and shown once ([admin.md](../admin.md)). Get a new one there, set it at the hidden prompt with `secret put` (live) or the Preview forms, then retire the old one in Kinmeet mail. If Kinmeet mail can't issue a new secret for an existing client, register a new app and change `OIDC_CLIENT_ID` in `wrangler.jsonc` by pull request                                                                                                                                                                        | Sign-in fails between the two steps; do it at a quiet time                                                         |
| `DATA_KEY`                                   | **Not yet.** A rotation adds the new key as `DATA_KEY` and keeps the old one as `DATA_KEY_PREVIOUS` until every value is re-sealed ([ADR-0015](../adr/0015-standard-tier-encryption.md)). The re-sealing job and its own runbook come with #224. Until then, if the key may have leaked, treat it as an incident. Never the same value as `SAFEGUARDING_KEY`                                                                                                                                                                                                                      | -                                                                                                                  |
| `BLIND_INDEX_KEY`                            | **Don't rotate** without a re-index job (14.6), which does not exist yet                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | -                                                                                                                  |
| `SAFEGUARDING_KEY`                           | Founder only: [rotate the safeguarding key](rotate-safeguarding-key.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | See that runbook                                                                                                   |
| `REVIEWER_TOKEN` (GitHub Actions)            | Make a new fine-grained token in GitHub with the same permissions as the old one ([pr-reviews runbook](pr-reviews.md)), update the repository's Actions secret `REVIEWER_TOKEN`, then delete the old token                                                                                                                                                                                                                                                                                                                                                                        | Nothing                                                                                                            |
| Cloudflare API tokens                        | **My Profile**, **API Tokens**, the token's menu, **Roll** ([Roll tokens](https://developers.cloudflare.com/fundamentals/api/how-to/roll-token/)). Rolling keeps the permissions and ends the old value at once, so update wherever it is used straight away. The Workers Builds token can't be rolled in place: a rolled token breaks the builds, so make a new token and select it under the Worker's **Settings**, **Build** ([Workers Builds, troubleshooting](https://developers.cloudflare.com/workers/ci-cd/builds/troubleshoot/#stale-api-token))                         | Builds fail until the new token is selected                                                                        |

`BOT_KEY_K1` and `K2`, `BACKUP_PUBLIC_KEY` and `BANK_AIS_TOKEN` are not set yet; their steps are added here when they are.

## Check it worked

- **Names, never values:** `bunx wrangler secret list --env live --config wrangler.jsonc` lists the secret names on live. The [secrets inventory](../inventory/m0-secrets.md) shows what should be there.
- Live: https://kinmeet.org.uk answers; for `AUTH_SECRET` or `OIDC_CLIENT_SECRET`, sign in at https://kinmeet.org.uk/admin; for `TURNSTILE_SECRET_KEY` or `RATE_LIMIT_HMAC_KEY`, send a made-up response to an open form on staging first.
- Staging: https://preview.kinmeet.org.uk does the same with made-up data.

## If something goes wrong / how to undo

- **A generated value was set wrongly:** set a fresh one the same way. There is nothing to restore, because the old value is not needed (except `EMAIL_LOG_HMAC_KEY` and `SUPPRESSION_HMAC_KEY`, which are never rotated, and `DATA_KEY`, which keeps its previous key).
- **Turnstile fails after the two hours:** the Worker still has the old secret. Set the current one from the widget's settings.
- **Sign-in fails after rotating `OIDC_CLIENT_SECRET`:** check that the client id and secret on that environment belong to the same Kinmeet mail app.
