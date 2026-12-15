# Cloudflare

- **Only touch the Kinmeet account, `0fa695ccf43f64b3eb9fae94520109b4`.** The Cloudflare connection can see other accounts; never read from or write to them. Pass `account_id` explicitly on every API or MCP call, and set `account_id` in the `wrangler` config.
- **Environments:** one Worker, `platform`. Live is its production, built from `live`, with the `kinmeet-live` resources. Every other branch gets a Preview, built with the `previews` block of `env.live`; the Preview of `main` is staging. Previews share the made-up-data `kinmeet-staging` resources and their own secrets, and sit behind a Cloudflare Access app for the team. Admin sign-in is through Kinmeet mail (ADR-0012), not Access. Staging and Previews never hold real personal data. See `docs/deploys.md`.
- **Data stays in Europe:** D1 databases use the Western Europe location hint; R2 buckets use the EU jurisdiction.
- **Deploys:** Workers Builds deploys everything. Merge to `main` updates staging. Live deploys only when the founder merges `main` into the protected `live` branch with a merge commit ([release runbook](../../docs/runbooks/release.md)). Never run `wrangler deploy` for live by hand.
- **Database changes** only through versioned D1 migrations, forward-only, applied to staging first by the build of `main` and to live by the release build. Each must work with the code already on live (expand, then contract). Use the `kinmeet-new-migration` skill and the [migrations runbook](../../docs/runbooks/migrations.md).
- **Keep Cloudflare script injection off** (Web Analytics, Rocket Loader, Email Obfuscation, Zaraz and similar). They would add third-party or inline scripts and break the no-tracking rule.
- **Secrets** via `wrangler secret put --env <env>`; never in `wrangler` config `vars`.
- **Bindings** are typed: regenerate types with `wrangler types` after changing the `wrangler` config, and commit the result.
- Check current Cloudflare documentation (the docs tool or `docs/research/`) before relying on remembered behaviour; the platform changes quickly.
