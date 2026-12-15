# ADR-0011: A fuller forms engine and builder, under Kinmeet's purpose rules

- **Status:** Accepted (the founder, 15 December 2026)
- **Date:** 15 December 2026
- **Author:** Forms port (agent working for the founder)
- **Reviewers:** the founder; security, privacy and safeguarding review before phase 2 merges
- **Related:** issue #173; ADR-0010 (forms part superseded once phase 4 lands); plan section 07; F8, SG6, P3, P4, P5

## Context

ADR-0010 made forms data, built on the site. Phase A (the engine) and part of phase B (the builder's API) were built, then work paused for the platform plan. On 15 December 2026 the founder asked to replace that engine and builder with a fuller design they already own, and licensed its code to Kinmeet for this repository (see [NOTICE.md](../../NOTICE.md); no other licence applies).

The ADR-0010 engine is deliberately small: six field types, steps of up to ten fields, one level of "show if", fixed stop reasons and a list of statuses. Every form that is coming (start a group, consent, incident, expense claim, volunteer application) needs more than that: real conditions, routing, repeating groups, calculations, versions that never change once published, and a review workflow.

The forces from ADR-0010 still hold: no tracking or third-party requests except Turnstile on public form pages; every field maps to a P3 purpose; access follows P4; SG6 hand-over on every free-text route; plain-text admin copy that passes the copy checks; bound SQL; no `v-html`.

## Decision

Adopt the fuller engine as `shared/forms/engine/` and its pure editing helpers as `shared/forms/builder/`, unchanged in behaviour, and put Kinmeet's own rules in a separate layer, `shared/forms/policy.ts`, that every publish and every read runs beside the engine's own checks.

- **One engine in two places.** The engine imports nothing from the platform (only Zod), so the builder's preview, the public page and the Worker run the same files. A shared case set (`engine/cases.ts`) is the contract and runs in workerd in CI.
- **A version is one immutable definition.** Editing happens in a draft version; Publish freezes it. A response keeps the version it answered.
- **Logic is data.** Conditions (all, any, none, nested to a set depth), routes to a page or an ending, and calculations from a fixed list of functions. Never script.
- **Each question carries a data class** (`public`, `internal`, `personal`, `free-text`, `special`), so retention, erasure and access can work per answer in phase 2.
- **The purpose still decides.** `policy.ts` maps each P3 field type in `shared/privacy/purposes.ts` to the engine's question types, and refuses anything a purpose does not cover; refuses `special` data outright until a purpose allows it; lets a form only narrow readers and shorten retention; refuses a reviewer who is not a reader; and runs the existing copy checks on every piece of admin text. `purposes.ts` itself is unchanged.
- **Turnstile** only where anyone can open the form (`needsTurnstile`).
- **Hand-over:** any form with free text (short or long text, or an "Other" answer) has "pass to safeguarding" (`hasFreeText`), into the interim store, as today.
- **Second approver:** needed for a new form; a change of purpose, readers or audience; a question added or changed in what it collects; a change of logic, which covers conditions, where a route leads, a group's limits, adding or taking away an ending or changing whether it stores anything, the email question, calculations and the stages with their moves; and always when a question is `special` or any text, in English or any translation, has a sensitive term (children, health, criminal records and the like). Rewording or translating alone does not need one unless it brings in a sensitive term: the founder's decision of 15 December 2026, which replaces the ADR-0010 ruling on #160 that any change to asking text needed a second person. The term list is English, so it can't see a sensitive term in Welsh: until a Welsh speaker has reviewed a Welsh list, new or changed Welsh asking text (questions, their help and options) and turning a language on each need a second approver.
- **Languages:** `engine/text.ts` keeps a form's words per language (`en-GB`, then `cy`) beside one set of ids and logic, so answers are checked and stored the same whatever language they were given in. The page asks for the form in the site's current language; fixed text (buttons, errors, notices) stays in `i18n/locales/`. The site's languages live in `shared/site-locales.ts`, and a test checks each is one a form can be offered in, with the same code. `localise` gives the page its words with an English fallback; the policy offers a language only when its translation is complete and current, and runs the copy checks on every language.
- **The first form** is the founding-trustee application (`shared/forms/seeds/trustee-application.ts`): the reviewed version 1 wording, a community name and a reply address as the only personal data, and the two stop answers routed to endings that store nothing.

## What changes from plan section 07 and ADR-0010

For the founder to confirm; each is a consequence of the fuller engine, not a new rule.

| Plan 07 / ADR-0010                                 | Now                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Six field types, five more later                   | 21 question types in the engine, but a form may use only those its purpose covers, so the effect is the same                                                                                                                                                                                                                                      |
| "Show if" one level deep                           | Full conditions to a depth of 3, page routing and calculations                                                                                                                                                                                                                                                                                    |
| Stop reasons (`under_18`, `not_independent`)       | Endings that do not submit, written and edited in the builder: nothing is stored, as before, and the author writes the message. The founder's decision of 15 December 2026 replaces ADR-0010's fixed list in code: adding or taking away a stop, changing where a route leads, or changing whether an ending stores, each needs a second approver |
| A list of statuses                                 | Workflow stages of six fixed kinds, with moves, required reasons on decisions, and optional review by score or vote                                                                                                                                                                                                                               |
| Sinks to typed tables                              | Outcome actions on a move: same idea, declared by the module that owns the table                                                                                                                                                                                                                                                                  |
| Rounds                                             | Where a form is offered (phase 2): open and close dates and an optional cap per placement                                                                                                                                                                                                                                                         |
| Answers in one JSON blob                           | One row per answer with its data class (phase 2)                                                                                                                                                                                                                                                                                                  |
| Admin text per locale in `text_json`               | Admin text in the definition in British English, with a translation per other language (Welsh first) keyed by where each piece sits. A language is offered only when every piece is translated and current; the English a piece was translated from is kept, so a later change to the English shows as outdated                                   |
| Second approval on field, purpose or reader change | The same, plus audience and logic changes, always for `special` data, and for a sensitive term in any language. Rewording or translating alone no longer needs one (the founder, 15 December 2026, replacing #160)                                                                                                                                |

## Phases

1. **Engine (this PR).** Engine, builder helpers, policy and the trustee seed, with tests. No running code changes; the ADR-0010 engine stays in place.
2. **Server.** D1 tables `forms_forms`, `forms_versions`, `forms_responses`, `forms_answers` and `forms_moves` (migration 0010), beside the ADR-0010 tables until phase 4. Publish with step-up and the second approver; public reading and sending at `/api/f/<slug>` (Turnstile, rate limit, idempotency, body cap; see `docs/api/forms.md` section 4); admin routes under `/api/admin/f`; moves through the stages; retention in the deletion job; and the hand-over to safeguarding. Built on the in-app sign-in's `requireActor` and `requirePermission` (`forms.create`, `forms.edit`, `forms.publish`, `forms.approve_second`, `submissions.read`, `submissions.move`, `submissions.decide`, `submissions.delete`, `safeguarding.hand_over`). A response's deletion date is set when it is stored, from receipt or from the form's closing date when the purpose counts from the end of a round, and starts again only from the event its purpose counts from in P3 (the founder's decision of 15 December 2026): each reply sent, for a say hello message, or the outcome being told, once, after a decision, for an application. Staff record these on the response (`POST /api/admin/f/<id>/responses/<rid>/event`). A move, even into a stage that ends the journey, does not change the date by itself. Only forms for anyone are served for now; forms for signed-in people wait for a route that checks sign-in. Review by score or vote, placements and export come with the screens that use them.
3. **Screens**, on Nuxt UI with icons served from our own origin, in steps:
   - **3a.** The public page at `/f/<slug>`.
   - **3b.** The builder at `/admin/forms`: the outline (pages, questions and text, moved by buttons so it works the same from a keyboard), question set-up, the form's own words, settings within the purpose, translations, a preview on the same engine, the problems list, and publishing with the second approver. Changes save on their own with undo and redo, and a save from an old revision stops and says so. Only the question types the form's purpose allows can be added. Logic in the builder: when a page, question or text is shown, routes from a page, and endings, built by choosing earlier questions and read back as a sentence.
   - **3c.** Calculations, repeating groups, checks on answers and stages in the builder. A repeating group is added from the outline and holds its own questions. Each question offers only the checks that suit its type (`RULES_FOR`); money is written in pounds and kept in pence. A calculation is built as rows of what it reads, joined by signs, and a formula the rows can't show is kept as written. Stages start from a ready-made set (received, in review, accepted, declined) and can be changed; moves are made by the form's readers, and a move into an accepted or declined stage asks for a reason by default. Stage keys are made once and never follow the names, because stored responses keep them. Moves by the person who answered and automatic moves, reviews with scores or votes, free patterns and file checks stay in the definition format but aren't offered in the builder yet.
   - **3d.** The responses screens at `/admin/forms/<id>/responses`: the list, newest first; one response read back against the version it was sent on; staff moves through the form's stages, with a reason for every decision; passing free text to safeguarding; and deleting early, which asks for the passkey again. Each needs a check on screen before it happens. Still to come: the review queue for stages that ask for votes, and export.
4. **Remove the ADR-0010 engine.** Move the copy helpers `policy.ts` uses out of `shared/forms/publish.ts`, then delete the old definition, runtime and routes.

## Options considered

| Option                                       | For                                                                | Against                                                                              |
| -------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| Adopt the fuller engine, with a policy layer | Already designed, tested and in use; covers every form on the plan | More code than today; a large builder UI to port; needs Nuxt UI                      |
| Extend the ADR-0010 engine                   | Smaller, already reviewed                                          | Would rebuild most of the fuller engine by hand, more slowly, and drift from it      |
| A form-builder module or service             | Least code                                                         | None found that runs on Workers with no third-party requests and our P3 and P4 rules |

## Consequences

- Easier: every planned form fits without new code; old answers keep their meaning when a form changes; the same checks run in the browser and on the server.
- Harder: more to review in phase 2 (per-answer retention and erasure) and phase 3 (a large builder).
- Kept doing: every change to `purposes.ts` needs the Privacy and Safeguarding Reviewer; `policy.ts` changes need the same review.
- Quizzes (marking) come with the engine. No purpose needs them yet, so the builder will not offer them until one does.

## Sources

- Repository code and tests in this PR; plan section 07; ADR-0010. Checked 15 December 2026.
