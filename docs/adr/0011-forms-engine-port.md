# ADR-0011: A fuller forms engine and builder, under Kinmeet's purpose rules

- **Status:** Accepted (the founder, 15 December 2026)
- **Date:** 15 December 2026
- **Author:** Forms port (agent working for the founder)
- **Reviewers:** the founder; security, privacy and safeguarding review before phase 2 merges
- **Related:** issue #173; ADR-0010 (forms part superseded by phase 4, #194); plan section 07; F8, SG6, P3, P4, P5

## Context

ADR-0010 made forms data, built on the site. Phase A (the engine) and part of phase B (the builder's API) were built, then work paused for the platform plan. On 15 December 2026 the founder asked to replace that engine and builder with a fuller design they already own, and licensed its code to Kinmeet for this repository (see [NOTICE.md](../../NOTICE.md)). Since D-49 (15 December 2026) the whole repository, this code included, is licensed `AGPL-3.0-only`; see [LICENSE](../../LICENSE).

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
   - **3d.** The responses screens at `/admin/forms/<id>/responses`: the list, newest first; one response read back against the version it was sent on; staff moves through the form's stages, with a reason for every decision; passing free text to safeguarding; and deleting early, which asks for the passkey again. Each needs a check on screen before it happens. Export to a spreadsheet (migration 0012 adds its audit entry): the server returns every response with the versions they were sent on, after a passkey check and the audit entry, and the screen makes the CSV file in the browser, so no copy is kept on the server. Still to come: the review queue for stages that ask for votes or scores.
4. **Remove the ADR-0010 engine** (the founder's decision of 15 December 2026: rebuild the old pages on the new engine, at the same addresses). Say hello and the founding-trustee application become forms on this engine, kept at `/say-hello` and `/roles/trustee/apply`, and the ADR-0010 engine goes in the same step (#194): its tables, definition, runtime, routes, screens and tests. Migration 0011 is a move, not a copy, so no second copy of anyone's answers is left beside the new one (Ezra, SG6). Each form keeps its old id and status, and its version 1 is its seed in `shared/forms/seeds/`, word for word. Every stored answer moves with its ids, dates and deletion date unchanged; the two checks the old engine required but never stored ("over 18" and "I've read the trustee rules") are recorded as yes, because it refused to send an application without them. The migration stops, changing nothing, on an answer, choice or form it doesn't know, or on a slug already taken (Theo). `/f/hello` and `/f/<role>` redirect to those addresses, so each form is at one. The application still loads the spam check only on its last page (#81). Dropping the old tables can't be undone by a migration: on live, the only way back is a Time Travel restore of the whole database, which is the founder's alone and would also roll back safeguarding items and every later response. The founder agreed to the drop on #194. The copy checks `policy.ts` uses moved to `shared/forms/copy.ts`, and the field types to `shared/privacy/purposes.ts`.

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

## Amendment: trimmed to what Kinmeet runs (M0 audit, 15 December 2026)

The M0 audit (FE-04, FE-06, #220) found the ported engine carried features no Kinmeet form uses and the server never runs. Each one was more schema, checks and tests for every reviewer to read, and #243 had to refuse them in `policy.ts` so a form could not show a stage or a move that never happens (FE-01). They are now taken out of the engine instead.

**Removed:**

- Quiz marking: the `marking` part of a definition, a question's correct `answer`, the marking functions and the `{ marking }` operand. `publicDefinition` stays, so every route that sends a definition to a browser still goes through one place, but there is nothing in the format left to strip.
- Moves by anyone but staff: automatic (`system`) moves with their `when` condition, moves by the person who answered (`submitter`), `systemMove`, `resubmitMove`, `statusOf`, `staffMoves` and the ready-made `reviewWorkflow`. `who` is always `staff`. A `returned` stage is refused at publish, because nobody can send changes back from it.
- Facts and attributes: the `{ fact }` and `{ attribute }` operands and their place in the context.
- Record and file questions: the `record` and `file` types, `source`, `peopleInvolved`, `openSearch` and the file rules (`fileTypes`, `maxFileSize`, `maxFiles`).
- Outcome actions on moves.
- The free `regex` rule and its `allowRegex` setting. Only the named `PATTERNS` remain (FE-06).
- `policy.ts` no longer needs its `feature-not-supported` refusal, because none of those features can be written any more.

The shared case set moved from the engine to `tests/unit/forms-engine/cases.ts`. It runs in the Worker runtime only.

**Kept:** repeating groups and calculations, because expense claims need them; routes, endings and translations, which the planned forms need; review panels (scores or a vote, with their tally and summaries), because the review queue (#196) uses them; the respondent item and the reach checks; and every other question type a purpose could reasonably allow later (text, email, phone, web address, number, money, date and time, choices, yes or no, rating, scale, address and consent). The purpose policy still decides which of those a form may use.

**What this means for stored forms:** the definition format is strict, so a stored definition that used any removed feature no longer parses, and is refused wherever it is read. No published version could ever use them: the builder never offered them, and publishing refused them (the server checks a definition without free patterns, no purpose allows `record` or `file` questions, and #243 refused the rest). Only a draft written by hand to the API could hold one, and that now fails closed as `form_version_invalid`. The two forms moved from the ADR-0010 engine (say hello and the founding-trustee application) use only text, email, choices, yes or no and consent. A feature can come back later through its own decision, when a purpose or module needs it.

## Amendment: file questions, facts and attributes, and a guarded free pattern come back (#332, 15 December 2026)

The founder asked for three of the removed features back: file questions, because applications and internal forms will want documents; facts and attributes, for internal forms; and the free `regex` rule, for free-text questions that need a set form of answer. Quiz marking, moves by the system or the person who answered, record questions and outcome actions stay out. Outcome actions will be planned separately with email templates, as a larger piece of work.

**Brought back into the engine:** the `file` type with `FileRef` answers and the `fileTypes`, `maxFileSize` and `maxFiles` rules; the `{ fact }` and `{ attribute }` operands, `Context.facts` and `Context.attributes`, and the `facts` and `attributes` check options with `unknown-fact`; the `regex` rule on `text.short` and `text.long` only, the `allowRegex` check option and `unsafe-pattern`. A file answer is now held to the engine's own ceilings (`FILE_MAX`: at most 10 files, with bounded names, ids and types, no unknown keys and no repeated ids). A file question can only be asked about as answered or not. A fact or attribute the server did not resolve is empty, so a comparison with it is false, and only the record's own keys are read.

**The pattern guard** (`shared/forms/engine/pattern-guard.ts`) replaces the old `runaway` heuristic, which Security found weak (FE-06). A pattern is compiled and run only when:

- it is at most 200 characters and compiles with the `u` flag;
- it has no backreference and no lookahead or lookbehind (other `(?` groups are refused as newer syntax the guard does not read);
- no repeated group holds a quantifier or a choice, which is what makes the work grow exponentially (`(a+)+$`, `(a|a)*b`, `(aa?)+$`);
- its worst case, worked out from the longest answer the question takes (`TEXT_MAX`: 200 or 5,000), is at most 1,000,000 steps. Each open-ended repeat counts as the answer's length, a bounded one as its range, and a pattern that does not start with `^` counts the answer's length once more. So `^[A-Z]+-\d+$` is fine on short text and refused on long text, and `.*foo.*` is refused.

The engine runs a pattern only after the answer has passed its type's length ceiling, and never runs one the guard refuses, even from a stored definition. No package was adopted: `safe-regex2` checks only the nesting, and `recheck` and `redos-detector` bring far more code than this one check needs.

**The policy keeps them off live forms until the server runs them** (`shared/forms/policy.ts`):

- A `file` question needs a purpose whose field types allow files. None does, and adding one is a reviewed change to `purposes.ts` with its own P3 row. It is also refused on every form while `FILE_STORAGE_READY` is false (`file-storage-missing`), because the server does not store files yet. Working uploads will come with the planned drive work: R2 under random names, size and type checks, and a permission check on every read (P5). Even then, a form anyone can open can't ask for files (`file-not-public`) until that has its own decision. Its data class is at least `personal`.
- Facts and attributes are allowed only on a form opened by named roles (`audience: 'role'`, `facts-internal-only`). The platform's check options (`PLATFORM_CHECKS`, used by the builder and on publish) declare no facts or attributes yet, so naming one is refused as `unknown-fact` until the server resolves it.
- The free pattern is allowed by `PLATFORM_CHECKS` once it passes the guard.
- Adding or changing a pattern needs a second approver, because `needsSecondApproval` compares each rule's value; so does adding or changing a fact or attribute condition, because conditions are part of a form's logic.

The policy runs on every read of a live version, so a version that breaks these rules is never answered. The server's call to `evaluate` passes no facts or attributes, so they are safely empty there.
