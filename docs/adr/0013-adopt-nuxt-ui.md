# ADR-0013: Adopt Nuxt UI, with every icon bundled at build time

- **Status:** Accepted (released to live by the founder in #189, 15 December 2026)
- **Date:** 15 December 2026
- **Author:** Claude, at the founder's request (no persona)
- **Reviewers:** Tech Lead; Security Reviewer (third-party requests, CSP); Accessibility Reviewer
- **Related:** ADR-0004 (CSP), ADR-0007 (fonts), ADR-0010 (forms), firm rule 1

## Context

ADR-0010 and `docs/research/form-builders.md` turned Nuxt UI down for rendering forms: it doesn't render from a schema, and it brings Tailwind, `@nuxt/fonts` and `@nuxt/icon`, whose Iconify API fallback is on by default. Since then the admin side has grown (form builder, mailboxes, sign-in), and hand-building accessible menus, dialogs, tables and form controls costs far more than adopting a maintained library. On 15 December 2026 the founder decided to adopt Nuxt UI, on condition that icons never reach a third-party server.

Constraints: no third-party requests (firm rule 1), a strict CSP with nonces only for Nuxt's own inline tags (ADR-0004), fonts served from our origin (ADR-0007), and WCAG 2.2 AA.

## Decision

Use Nuxt UI 4 (`@nuxt/ui` 4.13.2, with Tailwind CSS 4) for new interface work, starting with the admin side. Configure it so that it adds nothing from another origin:

- **Icons:** `@nuxt/icon` with `provider: 'none'`, `fallbackToApi: false` and `serverBundle: false`. Every icon is put into the client bundle at build time from collections installed locally (`@iconify-json/lucide`), found by scanning `app/` and `shared/`. Nothing is fetched at runtime: not from the Iconify API, not from a CDN, and not from our own icon endpoint. An icon name built at runtime must be listed in `icon.clientBundle.icons`, or it won't render. (On Cloudflare the default server bundle is `remote`, which would fetch collections from a CDN; turning it off avoids that too.)
- **Fonts:** `ui.fonts: false`. Our fonts stay as they are (ADR-0007).
- **Colour mode:** `ui.colorMode: false`. It adds an inline script, and the site has one theme.
- **Icons render as SVG** (`icon.mode: 'svg'`, added with the forms screens, #173). In the default CSS mode, an icon first drawn in the browser gets a `<style>` element added by script, which the CSP refuses without a nonce.
- **Theme:** Nuxt UI's colour variables point at our design tokens (`app/assets/css/nuxt-ui-theme.css`), so its text and buttons meet the contrast the rest of the site does.
- **Component styling (#314):** the shape and type of Nuxt UI's controls are set once in `app/app.config.ts`, through its `ui` overrides, mapped to the tokens in `tokens.css`. That covers buttons, text fields, form fields, radios and tick boxes, and notices (alerts, #368): every alert is a patch with a 3px outline in its colour, a pale tint behind and bark words, whatever its variant, and `tests/unit/app/assets/css/contrast.test.ts` reads those classes to check their contrast. Pages and components don't add their own classes for the same thing. Radios and tick boxes default to the `card` variant, so each choice is a tile, as the site's choices were before the forms engine.
- **Controls that set inline styles** (radio groups, for example) are drawn in the browser only, inside `<ClientOnly>`: the CSP refuses `style` attributes in server-rendered HTML, but allows styles set from script.
- **Empty `style=""` on server-drawn icons (#364):** Nuxt Icon draws every icon as an `<svg style="">`, and the CSP refuses even an empty style attribute. Rather than draw every icon in the browser only, the nonce plugin removes empty `style=""` attributes from the rendered page (`applyNonce` in `server/utils/html-nonce.ts`), as it already did on `<html>` and `<body>`. Removing an empty attribute changes nothing on the page, and text and attribute values are escaped, so it cannot match what someone wrote. Only empty values are removed: a server-rendered style with anything in it is still refused, so the rule above still applies. Don't widen the pattern.
- **CSS:** Tailwind's theme and utilities layers and `@nuxt/ui` are imported in `main.css`, but not Tailwind's preflight reset, so the existing pages keep their look. Our own CSS sits in a `legacy` cascade layer, above Tailwind's theme and Nuxt UI's base rules but below `utilities`, so a utility class on an element always wins over our element rules (#209; while it was unlayered, rules such as `fieldset { border: 0 }` silently beat every utility). The focus rules (`app/assets/css/focus.css`) are the one exception: they stay outside the layers, above `utilities`, on purpose, so our 3px bark ring beats Nuxt UI's own `focus-visible:outline-primary/25` ring (about 1.5:1 on cream) on every control (#266). They include the ring for a radio or tick box drawn as a tile: the ring goes round the tile, and the small control inside draws none (#314). Both halves sit in `focus.css`, so no utility or `ui` prop can drop one without the other. `forced-colours.css` is unlayered for the same reason. In forced-colours mode it gives the controls real borders and a system-coloured ticked state, in place of the theme's rings and fills, which that mode drops (#315).
- **A partial reset (#314):** `app/assets/css/reset.css` keeps the part of preflight that Nuxt UI's controls rely on: `border: 0 solid` on every element, buttons without the browser's padding, fill and colour, and fields that inherit the page's type. Without it, every button Nuxt UI draws, including its radio dots and tick boxes, kept the browser's grey outset border and fill. It leaves out preflight's margin, padding, list, heading and media resets, which the older pages depend on. It sits in the `base` layer, below `legacy`, so any rule there and any utility still win.

Existing public pages and components are not rewritten in this change. New screens use Nuxt UI; an existing screen moves over when it is next reworked.

## Options considered

| Option                                     | For                                                                                     | Against                                                                                           |
| ------------------------------------------ | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Nuxt UI 4, icons bundled at build (chosen) | Accessible, maintained components (Reka UI); forms, tables, overlays ready; less to own | Tailwind and a larger dependency tree; two styling systems until old screens move over            |
| Keep hand-built components                 | No new dependencies; one styling system                                                 | Every menu, dialog and table built and tested by us; slower admin work                            |
| Nuxt UI with `@nuxt/icon`'s defaults       | No set-up                                                                               | Falls back to the Iconify API and, on Workers, fetches collections from a CDN: breaks firm rule 1 |

## Consequences

- New UI work is faster, and accessibility comes from Reka UI's tested patterns; the axe scan still runs on every route.
- The bundled icon libraries still contain the Iconify API's address as a default. With `provider: 'none'` it is never called, and the CSP's `connect-src 'self'` would block it if it were. The no-third-party e2e test and the CSP keep guarding rule 1. Adding an icon collection means installing its `@iconify-json/*` package; never re-enable the API fallback.
- Until old screens move over there are two ways to style a page. The `.claude/skills` interface skills now assume Nuxt UI for new work.
- Turning on colour mode or `@nuxt/fonts` later needs its own ADR (inline script and CSP, font origin).
- More dependencies to keep pinned and updated (`security.md`).

## Sources

- Nuxt UI installation options and icon integration, ui.nuxt.com, checked 15 December 2026.
- `@nuxt/icon` 2.6.5 module options (`provider`, `fallbackToApi`, `serverBundle`, `clientBundle`), read from the installed package, 15 December 2026.
