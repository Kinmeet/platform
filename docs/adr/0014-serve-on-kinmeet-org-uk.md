# ADR-0014: Serve the platform on kinmeet.org.uk, with Previews under preview.kinmeet.org.uk

- **Status:** Accepted (released to live by the founder in #189, 15 December 2026)
- **Date:** 15 December 2026
- **Author:** Claude, for the founder
- **Reviewers:** Theo Marsh (Tech Lead), Nadia Haddad (Security Reviewer)
- **Related:** issue #184, ADR-0001, ADR-0012, #115

## Context

Until now the platform has been served on workers.dev:

- live at `platform.kinmeet.workers.dev`;
- Previews at `<branch>-platform.kinmeet.workers.dev`;
- staging at the `main` Preview.

Kinmeet now owns kinmeet.org.uk, which is in the Kinmeet Cloudflare account and already carries the mail service at `mail.kinmeet.org.uk`. The founder wants one Worker with Previews for every branch and deployment, all on the real domain.

Sign-in through Kinmeet mail (ADR-0012) needs one known origin per environment for its redirect URLs.

Cloudflare Worker Previews can use a custom domain. A domain `app.example.com` set to serve Previews only gives `<preview-name>.app.example.com`, and the docs say each deployment gets `<deployment-id>-<preview-name>.app.example.com`. In practice (the first Preview on 15 December 2026) a deployment came out as `<deployment-id>.app.example.com`; both are one label, so either is covered. Cloudflare creates the wildcard DNS record and certificate. With production switched off on that domain, only its subdomains route to the Worker: the bare host serves nothing.

## Decision

The founder chose these hostnames on 15 December 2026:

| Environment | Host                                                                                                                                                                                                             |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Live        | `https://kinmeet.org.uk`, a custom domain on the `platform` Worker's production. Admin is at `/admin` on the same origin.                                                                                        |
| Previews    | `https://<branch>.preview.kinmeet.org.uk`, with each deployment at `<id>.preview.kinmeet.org.uk`. They come from `preview.kinmeet.org.uk` as a custom domain with `previews_enabled: true` and `enabled: false`. |
| Staging     | `https://preview.kinmeet.org.uk`. A zone redirect rule (302, keeping the path and query) sends it to `https://main.preview.kinmeet.org.uk`.                                                                      |

The founder asked for staging on the bare host itself. Cloudflare has no way to pin one Preview there, so the redirect is the closest fit.

`SITE_ORIGIN` follows the hosts:

- live is `https://kinmeet.org.uk`;
- Previews are `https://*.preview.kinmeet.org.uk`, where `*` is exactly one DNS label and is honoured only when `KINMEET_ENV` is `preview`.

The redirect host is not an allowed origin, because pages are only ever served from `main.preview.kinmeet.org.uk`.

These are set up on Cloudflare outside the repository:

- An Access application covers `*.preview.kinmeet.org.uk` and `preview.kinmeet.org.uk`, with the existing admins policy. It was created before the domain.
- `preview.kinmeet.org.uk` is added to the Preview Turnstile widget, and `kinmeet.org.uk` to the live one.
- Email address obfuscation is off on every zone, Rocket Loader stays off, HTTPS is required, and the minimum TLS version is 1.2.

workers.dev stays on during the move. A follow-up turns off `workers_dev` and `preview_urls` once the custom domains have been proven.

## Options considered

| Option                                                                 | For                                                                                                                                                                                             | Against                                                                                              |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Apex for live, `<branch>.preview.kinmeet.org.uk` for Previews (chosen) | One origin for the site and admin keeps cookies, CSP and the origin check simple. Previews live under a subdomain that only ever serves Previews, so one wildcard covers them and nothing else. | Staging can't sit on the bare host without a redirect.                                               |
| `www.kinmeet.org.uk` for live                                          | Conventional.                                                                                                                                                                                   | An extra redirect and an extra host, with no benefit for this site.                                  |
| A separate `admin.kinmeet.org.uk`                                      | Splits admin from the public site.                                                                                                                                                              | It's the same Worker anyway. It would add a second origin to every check and every sign-in redirect. |
| Stay on workers.dev                                                    | No change.                                                                                                                                                                                      | Not the real domain. Only exact Preview URLs could sign in.                                          |

## Consequences

- **Sign-in.** The staging app in Kinmeet mail needs the redirect URL `https://*.preview.kinmeet.org.uk/api/auth/callback`, with the `*` standing for one label. Kinmeet mail accepts exact URLs only today, so the Kinmeet mail fork needs that narrow wildcard before branch Previews can sign in. The live app keeps one exact URL, so a Preview can never get a sign-in for live.
- **Deploys.** The custom domains reach Cloudflare when live deploys from `live`. `preview.kinmeet.org.uk` was also added directly, so Previews work before the next release. The first live release after this PR makes the site public at `kinmeet.org.uk`, and that release needs the founder's approval as always.
- **Checks.** The deployed-site check now loads `https://kinmeet.org.uk`. The zone features (Rocket Loader, email obfuscation, Zaraz, Web Analytics) now matter, because a zone serves the site. `scripts/check-cloudflare-features.ts` already covers every zone.
- **Certificates.** The certificate for `*.preview.kinmeet.org.uk` is issued after the domain is added. It can take a while after the first Preview.

## Sources

- [Worker Previews, custom domains](https://developers.cloudflare.com/workers/previews/custom-domains/), checked 15 December 2026.
- [Worker Previews, resources and routes](https://developers.cloudflare.com/workers/previews/resources/), checked 15 December 2026.
- Workers custom domains API (`PUT /accounts/{account_id}/workers/domains`, `previews_enabled` and `enabled`), checked 15 December 2026.
