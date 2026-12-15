# 06 Public website

[Back to the index](00-index.md)

## 6.1 Goals

- Explain Kinmeet plainly to young people, parents or carers and would-be volunteers.
- Let people say hello, apply for a role and (from M2c) report a concern, with the least data possible.
- Show groups and meets once public meets are allowed (M3, F7).
- No accounts, no tracking, no third-party requests except Turnstile on form pages (firm rule 1). Works without JavaScript for every read and every form submission.

## 6.2 Site map

```mermaid
flowchart TD
  H[/ Home/] --> A[/about: what Kinmeet is, how it is run/]
  H --> P[/all-ages-promise/ hidden until SG-01 adopted, D-40]
  H --> R[/roles: open roles list/]
  R --> RT[/roles/trustee/]
  RT --> AP[/roles/trustee/apply/]
  H --> SH[/say-hello: form 'say-hello'/]
  H --> G[/groups/ M3: list by area/]
  G --> GP[/groups/slug: group page and meets/]
  GP --> ICS[/groups/slug/meets.ics/ D-26]
  H --> M[/meets/ M3: upcoming meets/]
  H --> C[/report-a-concern/ M2c, emergency numbers first/]
  H --> POL[/policies and /policies/slug/]
  H --> SUM[/how-we-are-run: decision summaries, money summaries/ M3/]
  H --> N[/news: sign-up and archive/ closed until area 5]
  H --> PN[/privacy/]
  H --> DH[/how-we-handle-data/]
  H --> AS[/accessibility/]
  H --> F[/f/slug: any other public form/]
  H --> SI[/sign-in/ unlinked, for volunteers/]
```

Pages marked M2 or M3 are built in their milestone and switched on by a configuration flag in the database (`site_settings.public_meets_enabled`), so nothing is visible before the gate.

## 6.3 Page inventory

| Page                      | Milestone                              | Source of content                              | Notes                                                                                                        |
| ------------------------- | -------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Home                      | M1                                     | Pages engine (from M2a; fixed component in M1) | Pre-launch message: what Kinmeet will be, how to help, how to say hello. Newsletter band hidden until area 5 |
| About                     | M1                                     | Pages engine                                   | How Kinmeet is run (F3 to F5), no names                                                                      |
| Roles list and role pages | M1                                     | Pages engine, `kind = 'role'`                  | Each role page links its application form; closed roles show "not open yet"                                  |
| Apply                     | M1                                     | Forms engine                                   | `/roles/<slug>/apply`                                                                                        |
| Say hello                 | M1                                     | Forms engine                                   | Disclosure guidance above the form (go-live condition 2)                                                     |
| Privacy notice            | M1                                     | Pages engine, `kind = 'policy'`                | From P9 draft; names the founder's controller status (D-16) and Turnstile                                    |
| How we handle data        | M1                                     | Generated from `purposes.ts`                   | Plain-English table of every purpose, retention and who can read it. Cannot drift from code                  |
| Accessibility statement   | M1                                     | Pages engine                                   | Required for a public-sector-style standard we choose to meet                                                |
| All-ages promise          | M1 build, shown after SG-01 adoption   | Pages engine                                   | D-40                                                                                                         |
| Policies                  | M1 onwards                             | Pages engine                                   | Adopted versions with "adopted on" note                                                                      |
| Groups and meets          | M2a build, M3 on                       | Groups and meets tables                        | Approximate location policy D-27                                                                             |
| Report a concern          | M2c                                    | Browser-encrypted form                         | Never live before the outside review                                                                         |
| How we are run            | M3                                     | Summaries pages                                | Quarterly money summaries, decision summaries, annual safeguarding numbers                                   |
| News                      | Built M1 (phase E), opens after area 5 | Mail lists and campaigns                       | Public archive per campaign setting                                                                          |

## 6.4 Layout, components and design

- Design follows the website mock-up and the brand Design Artifacts: Fredoka for headings, Atkinson Hyperlegible for body, self-hosted (no font CDN). A Welsh-glyph check is D-15.
- Design tokens in `app/assets/tokens.css` (colour, spacing, radius, type scale) with light and dark themes and a `prefers-reduced-motion` path.
- Interface work uses **Nuxt UI** (ADR-0013, 15 Dec 2026), with icons bundled from Lucide and no calls to third-party servers. Fonts and colour mode stay ours. Older pages keep their look until restyled.
- Components (`app/components/`): `SiteHeader`, `SiteFooter`, `SkipLink`, `PageBody` (renders the safe block structure), `RoleCard`, `FormRenderer` (from the forms engine), `EmergencyBanner`, `MeetCard`, `GroupCard`, `Notice`, `StepIndicator`.
- No images of people. Illustrations only, self-hosted.

## 6.5 Accessibility

- Target WCAG 2.2 AA; tested with axe in Playwright on every public page and every form step, plus a manual keyboard and screen-reader pass at each milestone review.
- Every form field has a visible label, hint and error message tied by `aria-describedby`; errors summarised at the top with links (GOV.UK pattern).
- Plain English; reading age checked on fixed copy (aim for 9 to 11 years for public pages, because many readers are young).
- Touch targets at least 44 by 44 pixels; focus always visible; colour contrast 4.5:1 for text.

## 6.6 Works without JavaScript

- Pages are server-rendered; hydration is an enhancement.
- Every form posts as a normal HTML form to the same endpoint; the endpoint answers with a redirect to a result page if the request is not `fetch`. Multi-step forms keep progress in a signed, short-lived hidden field (no server draft).
- Turnstile needs JavaScript. Without it the form shows "this form needs JavaScript for spam protection; you can also email hello@" (go-live condition list includes this text).

## 6.7 Languages

- English (`en-GB`) at launch. All fixed text in `i18n/locales/en-GB.json`. Admin text stored per locale.
- Welsh (`cy`) in M4 or earlier if a translator is found; adding it is a locale file plus admin text, no code changes (DP7). A copy check refuses missing keys.

## 6.8 Search engines and sharing

- Staging and every Preview: `noindex` header and robots disallow all.
- Live: `noindex` until the domain exists and the founder decides (D-14). Recommended: index the public pages once on the real domain; never index `/f/*` result pages, `/api/auth`, `/admin`, `/portal`.
- Open Graph tags with a self-hosted image; no social widgets.

## 6.9 Headers and caching

- Every response carries the security headers in [14](14-security.md#143-headers-and-browser-rules) (nonce CSP, HSTS on the real domain, `Referrer-Policy: no-referrer`, `Permissions-Policy` denying everything).
- Public pages: `Cache-Control: public, max-age=300` at the edge, purged on publish. Form pages and anything personal: `no-store`.
