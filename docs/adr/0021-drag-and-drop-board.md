# ADR-0021: Drag and drop on the responses board with dnd-kit

- **Status:** Proposed
- **Date:** 16 December 2026
- **Author:** Mei Lin Tan (Frontend Engineer)
- **Reviewers:** Theo Marsh, Nadia Haddad, Robin Achterberg
- **Related:** issue #387, PR #403, P5, ADR-0013

## Context

The founder asked for an optional board view of a form's responses, with a column per stage and cards dragged between stages, built with dnd-kit's Vue package. The strict content security policy allows no inline styles or style elements without the page's nonce. dnd-kit adds one `<style>` element while a card is dragged, and its default accessibility plugin adds ARIA attributes and an English live region of its own.

## Decision

Use `@dnd-kit/vue` and `@dnd-kit/dom` (0.5.4, MIT) for the board only, with:

- the page's CSP nonce, read from Nuxt's own nonced script tag, passed to dnd-kit's `StyleInjector`, so its one style element is allowed without loosening the policy;
- the default `Accessibility` plugin left out: cards are plain buttons, and every move has a keyboard path by opening the card and using its next step (WCAG 2.5.7);
- the pointer sensor only (the keyboard sensor's Space and Enter would clash with the button), with dnd-kit's default activation: 5px of movement or 200ms for a mouse, a 250ms press for touch, so a click opens the card and a phone still scrolls;
- no drop animation under reduced motion.

The server decides every move; a drop is only a way to choose one.

## Options considered

| Option                                                                                  | For                                                                  | Against                                                                                              |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| dnd-kit (chosen)                                                                        | The founder's choice; maintained; no requests; small; works with CSP | Pre-1.0 API; its style element needs our nonce                                                       |
| Native HTML5 drag                                                                       | No dependency                                                        | Doesn't work on touch screens; awkward drop feedback                                                 |
| dnd-kit with its sheet copied into `forms-responses.css` and `StyleInjector` turned off | No nonce hand-off                                                    | The sheet is internal to dnd-kit and changes between releases; a stale copy breaks dragging silently |
| No drag (open only)                                                                     | Least code                                                           | Not what the founder asked for                                                                       |

## Consequences

- Only fixed CSS may ever be registered with `StyleInjector`: never a string built from data.
- One more place uses the page's nonce. It is only handed to dnd-kit's own style element, never to text we didn't write. A change to how nonces are made must keep `script[nonce]` readable on the client, or the board's drag styles are refused (the drag still works; the card doesn't follow the pointer).
- dnd-kit is pre-1.0: upgrades need the board's end-to-end drag test, which fails on any CSP violation.
- Removing the board later means removing two dependencies and three components.

## Sources

- dnd-kit documentation, https://dndkit.com (checked 16 December 2026).
- Package source for `StyleInjector`, `Accessibility` and the pointer sensor's defaults in `@dnd-kit/dom` 0.5.4.
