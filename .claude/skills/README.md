# Project skills

Two kinds of skill live here.

- **Kinmeet's own** (`kinmeet-*`): the review checklist, privacy check, copy check and migration guide. `CLAUDE.md` lists them.
- **Shared skills** taken from another project of the founder's on 15 December 2026 and adapted to this repository. They came there from public MIT-licensed collections; each keeps its upstream `LICENSE.md`.

`CLAUDE.md`, `docs/handbook.md` and `.claude/rules/` win wherever any skill says something different. So do the `kinmeet-*` skills: the shared ones add general craft, never a weaker rule.

## Interface and Nuxt

Skills with `paths` load on their own when an agent works on matching files. Skills marked _by name_ never load on their own: type `/<name>` to use them.

| Skill                      | Loads for                               | Covers                                                                                                                                   |
| -------------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `nuxt-app`                 | `app/**`, `nuxt.config.ts`              | Nuxt 4 app rules: data fetching, `useState`, hydration, route rules, SEO, errors, accessibility.                                         |
| `nuxt-server`              | `server/**`, `shared/**`                | General Nuxt and h3 server behaviour. Routes here import from `h3`, as the existing ones do.                                             |
| `scannable-ui`             | pages, components, layouts              | Edges and alignment, grouping, emphasis through contrast, cards only when earned, visible states.                                        |
| `design-judgment`          | pages, components, layouts, composables | The user's why, Tesler's law, purposeful empty states, designing for context, forming an opinion.                                        |
| `better-accessibility`     | pages, components, layouts              | Keyboard, focus, accessible names, forms, announcements, motion and zoom against WCAG 2.2 AA.                                            |
| `better-writing`           | locale file, pages, components          | Labels, errors, empty states and confirmations. Works alongside `kinmeet-copy-check`, which wins.                                        |
| `mobile-native`            | layouts, CSS, `app.vue`                 | Phone fixes: hover on touch, tap highlight, `dvh`/`svh`, input zoom, overscroll, safe areas.                                             |
| `ui-review`                | `/ui-review [file, folder or route]`    | Audits a screen against the Kinmeet rules and the skills above, and reports prioritised findings with fixes.                             |
| `viewport-audit` (by name) |                                         | Sweeps every route from 320px to 1920px on a local build with Playwright, repairs overflow, and leaves an overflow test in `tests/e2e/`. |
| `break` (by name)          |                                         | Renders one component under worst-case content on a throwaway page and reports what broke.                                               |
| `nuxt-ui` (by name)        |                                         | Reference only. **Kinmeet has not adopted Nuxt UI**; see below.                                                                          |

## Engineering

| Skill                                     | Use it for                                                                                                                                  |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `tdd`                                     | Building or fixing test-first in vertical slices, at the seams in `.claude/rules/testing.md`.                                               |
| `diagnosing-bugs`                         | Hard bugs and slow paths: a tight red loop first, then ranked hypotheses, then the fix with a regression test.                              |
| `review-branch`                           | Reviewing a branch or PR against `origin/main` on two axes: the standards (with the `kinmeet-pr-review` checklist) and the issue it closes. |
| `codebase-design`                         | Vocabulary for deep modules, seams and adapters; used by the skills below and by refactor work.                                             |
| `improve-codebase-architecture` (by name) | A refactor or simplicity pass: find shallow modules, report them as an HTML page, then talk one through.                                    |
| `domain-modeling`                         | Sharpening terms and recording decisions while designing, in `docs/glossary.md` and `docs/adr/`.                                            |
| `grilling`                                | Stress-testing a plan or design with rounds of numbered questions, each with a recommended answer.                                          |
| `grill-me` (by name)                      | Shortcut for `grilling`.                                                                                                                    |
| `grill-with-docs` (by name)               | `grilling` plus `domain-modeling`.                                                                                                          |
| `prototype`                               | Throwaway answers to a design question: a logic demo, or UI variants on the real page behind `?variant=`.                                   |
| `research`                                | Primary-source research by a background agent, written up in `docs/research/`.                                                              |
| `writing-for-agents`                      | Writing or editing a skill, `CLAUDE.md` or a rule.                                                                                          |

## What changed for Kinmeet

- `paths` now point at this repository's single-app layout (`app/`, `server/`, `shared/`, `i18n/locales/`).
- Each "In this repository" section was rewritten for Kinmeet: our own components and CSS, `t()` with `i18n/locales/en-GB.json`, firm rule 1 (no third-party requests), made-up test data, the Vitest `unit` and `nuxt` projects, the Playwright `desktop` and `mobile` projects, and admin pages behind Cloudflare Access.
- Glossary and decisions map to `docs/glossary.md` (created when first needed) and `docs/adr/` with its template. The F, SG, S and P decisions are never reopened.
- Commands use Bun (`bun run`, `bunx`, `bun add`), never npm, npx, pnpm or yarn.
- `nuxt-app` and `nuxt-server` were written for Nuxt 4.7; this app is on 4.6, so each says to check a 4.7 API exists and to follow the existing `h3` imports.

### Nuxt UI

The skills were written for a project that uses Nuxt UI and Tailwind. Kinmeet uses neither: ADR-0010 and `docs/research/form-builders.md` rejected Nuxt UI for forms, partly because `@nuxt/icon` calls the Iconify API by default, which breaks firm rule 1. So `nuxt-ui` is by name only and carries a warning, and `scannable-ui`, `design-judgment`, `ui-review` and the interface skills say to keep each principle but build it with our own components. Adopting Nuxt UI would need an ADR and the founder's agreement.

## Sources

- `nuxt-ui`: github.com/nuxt/ui `skills/nuxt-ui` at v4.13.1 (MIT).
- `better-accessibility`, `better-writing`, `viewport-audit`, `break`: github.com/jakubkrehel/skills at `d845f35` (MIT).
- `mobile-native`: github.com/emilkowalski/skills at `5feb474` (MIT).
- `tdd`, `diagnosing-bugs`, `review-branch`, `codebase-design`, `improve-codebase-architecture`, `domain-modeling`, `grilling`, `grill-me`, `grill-with-docs`, `prototype`, `research`, `writing-for-agents`: github.com/mattpocock/skills at `1fffdf0` (MIT). `review-branch` is upstream's `code-review`, renamed so it does not shadow the built-in `/code-review`.
- `scannable-ui`, `design-judgment`, `nuxt-app`, `nuxt-server`, `ui-review`: written for the source project from the Nuxt docs and two talks by Kole Jain; see each skill's `metadata`.

## Updating

Compare against the upstream repository, copy the changed files over, then put back each skill's Kinmeet lines, the `paths`, and the mappings above.
