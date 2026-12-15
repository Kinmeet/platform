# ADR-0015: Public forms need JavaScript

- **Status:** Proposed
- **Date:** 15 December 2026
- **Author:** Mei Lin Tan (Frontend Engineer)
- **Reviewers:** Robin Achterberg, Ezra Quinn, Theo Marsh
- **Related:** issue #206, M0 audit APP-02, plan 6.6, ADR-0011, ADR-0013

## Context

Plan 6.6 says every public form posts as a normal HTML form, with progress kept in a signed hidden field, so a form works with JavaScript off. Only the spam check (Turnstile) was expected to need it, with a fallback line pointing to email.

Since ADR-0011, public forms are drawn by the forms engine in the browser. ADR-0013 renders them client-only, because Nuxt UI's controls set inline styles that our CSP refuses in server-rendered HTML. The engine's conditions, routes, calculations and repeating groups run in the browser and again on the server. No ADR recorded that the no-JavaScript route had gone, and the `noscript` text offered no other way to reach us.

Turnstile needs JavaScript in any case. A form that posts without it can't pass the spam check, so the HTML-post route could only ever have reached a "please email us" page.

## Decision

Public forms need JavaScript. Plan 6.6's HTML-post route is withdrawn. Instead, every public form page:

1. is server-rendered around the form, so its title and any notes above it (such as say hello's danger note) show with JavaScript off;
2. shows a `noscript` message that says the form needs JavaScript. A page offers an email address there only when that inbox already serves the form's purpose, with the same readers: say hello gives the shared hello inbox (`HELLO_ADDRESS` in `shared/contact.ts`). Applications and `/f/<slug>` forms give no address, because an application emailed to the hello inbox would reach the wrong readers (P4) and lose its purpose and keeping time (P3). A role's own inbox can be added there once it exists (#171).
3. shows notes about how answers are kept only where the form can run, since emailed messages don't get that handling.

Once accepted, this replaces plan 6.6's no-JavaScript route, and the go-live condition on the no-JavaScript text is checked against point 2. The founder can overrule this in review.

## Options considered

| Option                                                  | For                                                        | Against                                                                                                                                     |
| ------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Need JavaScript, offer email (chosen)                   | Matches the code and Turnstile; one rendering path to test | People with scripts blocked must email instead                                                                                              |
| Build the HTML-post route of plan 6.6                   | Works on locked-down devices up to the spam check          | A second, server-side renderer of every question type and condition; still stops at Turnstile, so it ends in the same email fallback anyway |
| Server-render the engine with CSP exceptions for styles | Questions visible without JavaScript                       | Loosens the CSP (`style-src 'unsafe-inline'` or hashes per control), which the security rule forbids; sending still needs JavaScript        |

## Consequences

- One rendering path for forms, tested in the browser.
- Someone on a device that blocks scripts is told plainly to turn them on, or, on say hello, to email the hello inbox. That inbox becomes a public route for free text, so before the first public form opens it needs a P3 purpose, readers, retention and a safeguarding hand-over (SG6). That is tracked in #259 and belongs on the go-live list. It is a role address, never a person's.
- Messages sent by email skip the form's purpose and retention handling. Mail retention is set by area 5 and the mail platform (plan 08), not by this ADR.
- The end-to-end tests check say hello and the trustee application with JavaScript off.

## Sources

- [Cloudflare Turnstile client-side rendering](https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/) (the widget is a script), checked 15 December 2026.
