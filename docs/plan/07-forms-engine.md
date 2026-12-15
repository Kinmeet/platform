# 07 Forms engine and builder

[Back to the index](00-index.md)

_Rewritten on 15 December 2026. The engine is now the one adopted in ADR-0011 (merged in #175 to #183). The ADR is the detailed reference. This section records the design and the founder's rulings, and what's still to come._

Every way the public or a volunteer gives us information is a stored form (DP1): say hello, applications, start a group, consent, incident, expense claim, survey, meet checklist.

## 7.1 Layers

```mermaid
flowchart LR
  ENG[shared/forms/engine: definitions, conditions, routes, endings, calculations, stages, text per language] --> POL[shared/forms/policy.ts: Kinmeet purpose rules]
  PUR[shared/privacy/purposes.ts: P3 rows] --> POL
  POL --> PUB[Publish checks + second approver]
  POL --> SRV[Server: /api/f, /api/admin/f, D1 forms_* tables]
  ENG --> UI[Public page /f/slug, builder /admin/forms, responses]
```

- **The engine** is pure (it imports only Zod), so the builder preview, the public page and the Worker all run the same code. `engine/cases.ts` is the shared test contract and runs in workerd in CI.
- **The policy layer** keeps Kinmeet's rules apart from the engine. A form may use only the question types its purpose covers. `special` data is refused until a purpose allows it. A form can only narrow readers and shorten retention, never widen or lengthen them. A reviewer must be a reader. Copy checks run on every piece of admin text, in every language.

## 7.2 What a form can do

| Feature                 | Design                                                                                                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Question types          | 21 in the engine. Each form can use only the ones its purpose allows                                                                                                                       |
| Data class per question | `public`, `internal`, `personal`, `free-text`, `special`. This drives encryption ([22](22-encryption-by-default.md)), retention, erasure and access per answer                             |
| Logic                   | Conditions (all, any, none, up to 3 levels deep), routes to a page or an ending, calculations from a fixed list of functions. Logic is data, never script                                  |
| Endings                 | Written in the builder. An ending can store nothing, which replaces the old fixed stop reasons (`under_18`, `not_independent`)                                                             |
| Stages                  | Six fixed kinds, with moves, a reason required on decisions, and optional review by score or vote. Default set: received, in review, accepted, declined. Stage keys never change once made |
| Outcome actions         | Run on a move. They replace "sinks": the module that owns a table (groups, consents, incidents, expenses, volunteers) declares the action                                                  |
| Placements              | Where a form is offered, with open and close dates and an optional cap. They replace rounds                                                                                                |
| Languages               | `en-GB`, then `cy`. A language is offered only when its translation is complete and up to date                                                                                             |
| Turnstile               | Only where anyone can open the form                                                                                                                                                        |
| Hand-over               | Any form with free text has "pass to safeguarding", always, and admins can't switch it off (DP9)                                                                                           |

## 7.3 Publishing and the second approver (founder's rulings, 15 Dec)

A second person with `forms.approve_second` and a fresh passkey check must approve:

- a new form; a change of purpose, readers or audience;
- a question added, or a change to what a question collects;
- any change of logic: conditions, where a route leads, a group's limits, adding or removing an ending or stop, whether an ending stores, the email question, calculations, stages and moves;
- any `special` question;
- any text, in any language, that matches a sensitive term;
- **any new or changed Welsh asking text, and turning a language on**, until a Welsh speaker has reviewed a Welsh term list.

Rewording or translating alone **doesn't** need a second approver unless it brings in a sensitive term. This replaces the #160 ruling. While the founder holds every role, D-08 applies.

## 7.4 Submission and retention

- `POST /api/f/<slug>`: body cap, same-origin check, Turnstile, rate limits, idempotency key, version check, engine validation, the policy check. The response is stored with the version it answered.
- Non-public answers are stored in the standard tier ([22](22-encryption-by-default.md)): the Worker validates them as now, then encrypts before storing. Until that lands, answers are plain text in `forms_answers` (exception in 22.6).
- **Retention** (founder, 15 Dec): the deletion date is set when the response is stored, counted from receipt or from the placement's close date. It restarts **only** from the event its P3 purpose counts from: each reply sent (say hello), or the outcome being told, once (applications). Staff record those events (`POST /api/admin/f/<id>/responses/<rid>/event`). A move between stages doesn't change the date, even into a final stage.
- Receipts never repeat what the person wrote.

## 7.5 Admin screens

- **Builder** `/admin/forms` (Nuxt UI): an outline that can be reordered by buttons (it works the same from a keyboard), question set-up, the form's own words, settings within the purpose, translations, a preview on the same engine, a problems list, and publishing with the second approver. It saves as you go, with undo and redo, and refuses a save made from an old revision.
- **Responses** `/admin/forms/<id>/responses`: list (newest first), each response read back against its version, moves with reasons, pass to safeguarding, delete early (fresh passkey).
- **Still to come:** a review queue for stages that use scores or votes; export (fresh passkey); placements screens; forms for signed-in people (own-email helpers need the platform's own sign-in, [05](05-identity-and-access.md)); inboxes in the same review screen ([08](08-mail-platform.md)).

## 7.6 Hand-over to safeguarding

Unchanged in purpose. A reader passes an item to safeguarding: it's copied into the safeguarding store, checked, then removed from the general view, leaving a tombstone. Today the store is `safeguarding_items` ([09.4](09-safeguarding.md#94-the-interim-store-until-m2c)). At M2c the item is sealed to the lead and deputy in the reader's browser instead ([09.5](09-safeguarding.md#95-m2c-records-encrypted-in-the-browser)).

## 7.7 Phases

| Phase                            | Content                                                                                                                                                                                                         | State                                                      |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| 1 Engine                         | Engine, builder helpers, policy, trustee seed                                                                                                                                                                   | Merged (#175)                                              |
| 2 Server                         | Migration 0010, `/api/f`, `/api/admin/f`, moves, retention, hand-over                                                                                                                                           | Merged (#180)                                              |
| 3 Screens                        | 3a public page, 3b builder, 3c calculations, repeating groups, checks and stages, 3d responses                                                                                                                  | Merged (#181 to #183). Review queue and export still to do |
| 4 Remove ADR-0010 engine         | Rebuild say hello and the role applications on the new engine **at the same addresses**, copy old answers across with their deletion dates, then remove the old tables, code and admin routes (founder, 15 Dec) | Next                                                       |
| 5 Encryption                     | Answers stored in the standard tier ([22](22-encryption-by-default.md)); existing answers re-written encrypted                                                                                                  | Before public forms open (D-43)                            |
| 6 Outcome actions and placements | For groups, consent, incidents, expenses, volunteers                                                                                                                                                            | M2a and M2b                                                |
