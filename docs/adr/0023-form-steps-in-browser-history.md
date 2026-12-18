# ADR-0023: A form's steps in the browser's history, as `?step=n`

- **Status:** Proposed
- **Date:** 18 December 2026
- **Author:** Mei Lin Tan (Frontend Engineer)
- **Reviewers:** Theo Marsh (Tech Lead), Robin Achterberg (Accessibility Reviewer)
- **Related:** finding B28 in the UX review, PR #435, ADR-0011 (forms engine), ADR-0018 (public forms need JavaScript), #20 (form-page security policy), APP-17 and #216 (leave warning)

## Context

A form on the site can have several steps: its pages, then "check and send", then an ending. Before this change they all lived at one address, so the browser's Back button left the form and lost every answer, when people expected it to go back one step (B28). Phones make this worse, because the system Back gesture is the usual way back.

Some things limit how we can fix it:

- Answers live only in the page's memory (ADR-0011, ADR-0018). We store nothing about a person before they send, so an address cannot bring back answers after a reload.
- Going onto or off a form page loads a fresh document, so only form pages get the security policy that allows Cloudflare's spam check (#20, `app/middleware/form-pages.global.ts`). Any history scheme must not trip that middleware.
- The leave warning (`useLeaveWarning`, APP-17) asks before someone leaves a page holding unsent answers. Moving between steps is not leaving, so it must not ask then, but it must still ask when Back finally takes someone off the form.

## Decision

Each step a person moves to gets an entry in the browser's history, through the Vue router, with its depth in the address as `?step=n` (`?step=2`). Only `FormsPage`, which shows a form on its own page, turns this on (the `history` prop on `FormsFill`).

- **Through the router, not `history.pushState`.** `FormsFill` calls `router.push({ query })`. The router then knows about each entry, and its watch on `route.query.step` hears the browser's Back and Forward like any other move.
- **What the number means.** Step 0 is where the form started and has no number. Each move forward pushes the next number and remembers what was showing there (the page, whether the check or a change from it was showing, and any ending). When the number in the address changes, the form shows the step it remembered.
- **The form-boundary middleware is not involved.** Only the query changes, never the path, so `crossesFormBoundary` is false and there is no fresh document load. The form keeps its document and its answers.
- **The leave warning.** A query change on the same route is a route update, not a leave, so `onBeforeRouteLeave` does not run and moving between steps never asks. Back from step 0 really does leave: to another page of the site it asks in our own dialog, and to another site or a closed tab the browser asks its own question (`beforeunload`), as before.
- **The on-screen Back is the browser's Back.** When there is a step behind, the form's own Back and "leave this ending" call `router.back()`, so the on-screen and browser Back buttons never disagree about where back is. With history off (the builder's preview), they change step directly, as before.
- **A reload or a shared address starts again.** The answers were in the page only, so a `?step=` that the page did not create itself means nothing. On load the form replaces it with the bare address and starts from the first step.
- **Some places are passed over.** Once answers are sent, or after "Send another" starts again, the steps behind no longer mean anything. They are marked empty, and the form moves on through them (`router.back()` or `router.forward()`, in the direction the person was going) without showing them. So Back from a sent form leaves the page, as it did before, rather than showing the sent answers again.

## Options considered

| Option                                    | For                                                                                                                 | Against                                                                                                                                       |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `?step=n` through the router (chosen)     | Back works as people expect; the router, middleware and leave warning already understand query changes on one route | The form must keep its own list of places and skip ones that no longer mean anything; a reload cannot restore a step                          |
| Keep one address (as before)              | Nothing to build                                                                                                    | Back leaves the form and loses every answer (B28)                                                                                             |
| Raw `history.pushState`                   | No router involvement                                                                                               | The router does not know about the entries, so its own navigation and the leave warning can fight with them                                   |
| A path per step (`/say-hello/2`)          | Readable addresses                                                                                                  | New routes for every form; a path change risks crossing the form boundary and loading a fresh document, which loses the answers               |
| Keep answers in `sessionStorage` per step | A reload could restore the step                                                                                     | Stores personal data in the browser before the person chose to send it, which the privacy rules and ADR-0018 avoid; also needs clearing rules |

## Consequences

- People can use the browser's or the phone's Back to go back a step without losing answers. The on-screen Back does the same thing.
- A reload, or opening a copied address, starts the form again. This is the same as before, and we say so in the code.
- `FormsFill` keeps a short list of places and a depth. Anything that changes the step outside `go()` (sending, a server refusal that moves to a page, "Send another") must keep that list right. The end-to-end tests in `tests/e2e/check-and-send.spec.ts` cover Back and Forward, a change from the check, a reload and sending.
- The builder's preview keeps history off, so previewing a form never fills the admin's history.
- No new dependency, no stored data and no change to headers or the security policy.

## Sources

- Vue Router, "Programmatic navigation" (`router.push`, `router.replace`, `router.back`, `router.forward`), checked 18 December 2026.
- Nuxt 4 docs, "Route middleware" and `navigateTo` with `external: true`, checked 18 December 2026.
- MDN, "Window: beforeunload event", checked 18 December 2026.
