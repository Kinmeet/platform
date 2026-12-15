# M0 audit: forms engine and shared/ (slice "forms-engine")

Scope: everything under `shared/` (forms engine, builder helpers, policy, copy, settings, figures, roles, seeds, privacy, auth/permissions, routes, pages, other shared files) and `tests/unit/forms-engine`, `tests/unit/shared`. Main at 40efd77. `bunx vitest run tests/unit/forms-engine tests/unit/shared`: 14 files, 287 tests, all pass. Findings were checked against the code. Where marked "verified", they were also run as a probe script against the real modules, using bun from the scratchpad.

## 1. Overall judgement

The engine is good code. It is pure, deterministic and carefully bounded: exact fractions for money, entries capped at max+1, a bounded fixed-point loop and Zod `jitless`. The behavioural tests read like a specification, and I found no correctness bug in evaluation, conditions, validation or translation.

The problem is that it is the wrong size for Kinmeet. It came over nearly verbatim from a bigger product. Today's two purposes allow only 7 of its 21 question types, and nothing in `app/` or `server/` calls marking, review panels (scores and votes), system moves, submitter moves, outcome actions, record and file questions, facts, attributes or the free regex rule. That is roughly 1,000 to 1,300 lines of engine plus about 800 lines of tests that Kinmeet reviews and maintains for no use.

The policy layer wraps the engine correctly where it looks: question types, special category, readers, retention, copy and second approval. But it only lists what is allowed for question types. Every other engine feature the platform does not run can still be published, because nothing refuses it. Separately, a question's data class can be lowered with nothing to stop it. That matters as soon as plan 22 keys encryption on the data class.

The rest of `shared/` (routes, nav, pages, settings, figures, roles, purposes) is small, sound and well tested. `auth/permissions.ts` has grants that cannot be used.

Recommendation: keep the engine, trim it to what Kinmeet runs or has planned (keep calculations and groups for expense claims), and make the policy fail closed.

## 2. Verdicts

| Module                                                                                            | Verdict      | Reason                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `forms/engine/{definition,evaluate,conditions,validation,values,calculations,text,respondent}.ts` | FIX          | Sound and tested; carries unused features (record, file, facts, attributes, regex, marking operands) that should be cut from the schema and code                   |
| `forms/engine/marking.ts`                                                                         | FIX (remove) | 217 lines of quiz marking that no purpose or screen uses; only `publicDefinition` is called, to strip keys nobody can set                                          |
| `forms/engine/workflow.ts`                                                                        | FIX          | Stage helpers in use; `tally`, `summarise`, `validScores`, `reviewWorkflow`, `resubmitMove`, `staffMoves` and `statusOf` are unused; `isFinal` has a wrong comment |
| `forms/engine/checks.ts`                                                                          | FIX          | Good checks, but about 40% covers unused features (actions, marking, system loops, review, sources); misplaced doc comment                                         |
| `forms/engine/reach.ts`                                                                           | KEEP         | Small, conservative and used for builder warnings                                                                                                                  |
| `forms/engine/cases.ts`                                                                           | FIX          | 778 lines of test fixture living in production `shared/` and exported from the engine's index; its header claims a browser run that does not exist                 |
| `forms/engine/types.ts`, `index.ts`                                                               | FIX          | Follows the trims; comment names a non-existent `upgradeDefinition`                                                                                                |
| `forms/policy.ts`                                                                                 | FIX          | Correct where it looks, but not fail-closed (FE-01), no data-class floor (FE-02), no length ceiling (FE-05), a gap in second approval (FE-07), a stale comment     |
| `forms/copy.ts`                                                                                   | FIX (small)  | `hasSensitiveTerm` still takes the old ADR-0010 `text_json` shape; the policy wraps each string to fit it                                                          |
| `forms/settings.ts`, `forms/figures.ts`                                                           | KEEP         | Small and right                                                                                                                                                    |
| `forms/roles/*`                                                                                   | KEEP         | Comments still say ADR-0010                                                                                                                                        |
| `forms/seeds/*`                                                                                   | KEEP         | Valid under the policy; tested                                                                                                                                     |
| `forms/builder/edit.ts`                                                                           | FIX          | Fine pure helpers; default data class for `text.short` is `internal` although it is free text (FE-02); id collection duplicated with `respondent.ts`               |
| `forms/builder/formula.ts`, `problems.ts`                                                         | KEEP         | Clean, and the round trip is checked (`formulaOf` re-derives and compares)                                                                                         |
| `privacy/purposes.ts`, `privacy/roles.ts`                                                         | KEEP         | The reviewed lists, as ADR-0011 says                                                                                                                               |
| `auth/permissions.ts`                                                                             | FIX          | Grants that cannot be used (FE-03); will be revisited in P4 (plan 05.4)                                                                                            |
| `routes.ts`, `site-nav.ts`, `pages/*`                                                             | KEEP         | Clear, and tested by route coverage                                                                                                                                |
| `copy/banned-terms.ts`, `turnstile.ts`, `site-locales.ts`, `deploy-env.ts`                        | KEEP         | Tiny and correct                                                                                                                                                   |
| `tests/unit/forms-engine/*`, `tests/unit/shared/*`                                                | KEEP         | Test behaviour, not implementation. Gaps are listed under FE-02, FE-05 and FE-07; marking and system-move tests go with the code                                   |

## 3. Findings (most severe first)

### FE-01: The purpose policy does not refuse engine features the platform never runs

- **Severity:** medium. **Confidence:** high. **Verified.**
- **Where:** `shared/forms/policy.ts:107-165`; `server/forms/store.ts:262-265` calls `checkDefinition(definition)` with no options.
- **What is wrong:** `policyProblems` only refuses things for question types. A definition saved through `PUT /api/admin/f/<id>/draft` can include any of these, and both `policyProblems` and `checkDefinition` return no errors:
  - `marking` with answer keys;
  - a `system` move with a `{ fact: 'anything' }` condition;
  - outcome `actions` naming any string;
  - `review` panels with named `people`;
  - a `returned` stage with a `submitter` move.

  The server never calls `systemMove`, `mark`, `resubmitMove`, `tally` or any outcome action. Because `checkDefinition` is called with no options, it does not check sources, facts, attributes or actions either.

- **Failure scenarios:**
  - An author publishes a form with an automatic move. Responses then sit in the first stage for ever.
  - A "returned for changes" stage is offered, but the person who answered has no way to send their changes back.
  - `review.reviewers.people` stores identifiers of people inside a form version. No retention rule covers that.
- **Fix:** make the policy fail closed. Add a `feature-not-supported` problem for `marking` and `answer`, `review`, `who !== 'staff'`, `actions`, and `fact` and `attribute` operands, until a purpose or module turns each one on. Better still, remove them from the engine (FE-04).

### FE-02: A question's data class has no floor, and the builder offers "public" for anything

- **Severity:** medium. **Confidence:** high. **Verified.**
- **Where:**
  - `shared/forms/policy.ts:119-123` checks only `special`;
  - `shared/forms/builder/edit.ts:80-100`: the default class for `text.short` is `internal`;
  - `app/components/forms/builder/FormsBuilderDetails.vue:112-113`: the comment says "may mark a question as more sensitive", but the list offers `public` to every type.
- **What is wrong:** an author can set a free-text message to `dataClass: 'public'`. The policy accepts it. The second-approval check does notice the change, but nothing tells the approver why it matters.
  - A new "What should we call you?" short-text question defaults to `internal`. But `hasFreeText` treats short text as free text, and the seeds mark the same question `personal`.
  - `server/forms/responses.ts:140-161` stores this class with each answer.
  - Plan 07.2 and plan 22 make the data class decide encryption, retention and access: non-public answers go to the standard tier.
- **Failure scenario:** once plan 22 lands, a long-text answer marked `public` is stored unencrypted and treated as public data.
- **Fix:**
  - Add a minimum class per type to the policy: `text.*` and "Other" at least `free-text`; `email`, `phone` and `address` at least `personal`. Refuse anything below the minimum.
  - Make `blankQuestion` start each type at its minimum.
  - Make the builder offer only classes at or above the minimum.
  - Add a test for each.

### FE-03: Permission grants that cannot be used

- **Severity:** medium. **Confidence:** high.
- **Where:** `shared/auth/permissions.ts:52-73`, against `server/api/admin/f/[id]/index.get.ts:14`, `approve.post.ts:11` and `responses/[rid]/move.post.ts:9,26`.
- **What is wrong:**
  - **A trustee approves blind.** The trustee role holds `forms.approve_second`, but loading the form (and the `revision` that approval needs) requires `forms.edit`, which a trustee lacks. A trustee-only approver either cannot approve or approves without seeing the version.
  - **A trustee cannot decide.** The trustee's `submissions.decide` is only read inside the move route, and that route requires `submissions.move`, which trustees do not hold.
  - **The chair cannot read.** `chair` is a reader of `trustee_application` in `purposes.ts:351` but has no `submissions.read`.

  All of this is hidden today because the founder holds every role (D-08).

- **Fix:** handle it with P4 (plan 05.4).
  - Add a read permission for pending versions, for example `forms.review`, given with `approve_second`.
  - Make `decide` imply the move route, or grant `move` with it.
  - Add a unit test that every granted permission reaches at least one route.

### FE-04: The engine is over-sized for Kinmeet

- **Severity:** medium (maintenance and attack surface). **Confidence:** high.
- **Where:** `shared/forms/engine/*`. The engine is about 3,600 lines, 778 of them in `cases.ts`.
- **What is wrong:**
  - **Most question types can never be published.** The two purposes allow 7 of 21 question types (`policy.ts:66-73`). `number`, `money`, the date and time types, `multiple`, `ranking`, `rating`, `scale`, `address`, `file`, `record`, `phone` and `url` are refused.
  - **Code with no callers.** Grepping `app/` and `server/` finds no caller of:
    - `mark`, `shownMarking`, `answerWords`, `keepAnswerKey`, `withoutAnswerKey`, `totalPoints` and `hasAnswerKey`;
    - `systemMove`;
    - `tally`, `summarise`, `validScores`, `reviewWorkflow`, `resubmitMove`, `staffMoves` and `statusOf`;
    - `respondentsOf` and `withRespondent` (internal only);
    - `CASES` (tests only).
  - **Features no caller sets.** No caller ever passes `allowRegex`, so `regex` is dead. `record`, `source`, `peopleInvolved`, `openSearch`, facts, attributes and `MARKING_OPERANDS` exist for features Kinmeet does not have.

  ADR-0011 says "the effect is the same", and for behaviour that is true. The cost is not: the schema, the checks and their tests all carry it, and every reviewer has to read it.

- **Fix:** trim in one PR per area.
  - Remove marking, review panels, system and submitter moves, facts and attributes, record and file questions, and the free regex.
  - Move `cases.ts` into `tests/`.
  - Keep groups, calculations, routes, endings and translations: expense claims and the other planned forms need them.
  - Narrow `QUESTION_TYPES` in the schema, or leave them and rely on FE-01's fail-closed policy.
  - Record the change as an amendment to ADR-0011.

### FE-05: No length ceiling on free text unless the author sets one

- **Severity:** low to medium. **Confidence:** high. **Verified.**
- **Where:** `shared/forms/engine/validation.ts:43-45` (any string passes) and `shared/forms/policy.ts`.
- **What is wrong:** with the `maxLength` rule removed from say hello's message, a 60,000-character message passes `evaluate` (`valid: true`). Taking the rule away does not need a second approver. Each answer is stored up to `ANSWER_MAX`, 64 KB (`server/forms/responses.ts:165`). This goes against "collect the minimum" and makes spam and abuse storage cheap.
- **Fix:** have the policy require `maxLength` on `text.short` and `text.long`, at or below a cap per purpose. Alternatively, give the engine a default ceiling (for example 500 and 5,000 characters). Count a change to `maxLength` in `shape()`.

### FE-06: The free regex rule has a weak guard against runaway patterns and is reachable in `evaluate`

- **Severity:** low (unreachable today). **Confidence:** medium.
- **Where:** `shared/forms/engine/checks.ts:178-180`, `validation.ts:171-178`.
- **What is wrong:** the `runaway` heuristic passes classic catastrophic patterns such as `(a|a)*$` and `\w*\w*\w*!`. Publishing refuses `regex` only because `allowRegex` is never passed, while `evaluate` runs any `regex` rule it finds. If someone later turns the setting on, the Worker's CPU can be pinned by a single answer.
- **Fix:** delete the `regex` rule (it is part of FE-04), or allow only the named `PATTERNS`.

### FE-07: `needsSecondApproval` misses some changes to what a question collects

- **Severity:** low. **Confidence:** high.
- **Where:** `shared/forms/policy.ts:167-180`.
- **What is wrong:** `shape()` compares the type, data class, option ids and `allowOther`. It leaves out:
  - `multiple`: a single-answer dropdown becoming multi-answer;
  - `scale`;
  - `validation`: removing a length cap.

  ADR-0011 says a question "changed in what it collects" needs a second approver.

- **Fix:** add these to `shape()`, with a test each.

### FE-08: Stale or wrong comments left from earlier designs

- **Severity:** low. **Confidence:** high.
- **Where and what:**
  - `engine/types.ts:5`: `upgradeDefinition` does not exist.
  - `policy.ts:214`: says the term list is in "`publish.ts`"; it is in `copy.ts`.
  - `engine/workflow.ts:247`: `isFinal` says a final stage starts "its retention period". That contradicts the founder's ruling of 15 December 2026 (a move does not change the deletion date). Nothing calls it for retention today, but the comment invites the wrong use.
  - `engine/checks.ts:575-576`: the `publishable` doc comment sits above `systemLoop`.
  - `forms/roles/{index,trustee,types}.ts`: the comments call the application "the stored form (ADR-0010)".
  - `engine/cases.ts:1-3`: says the cases also run in a browser; they do not.
  - `copy.ts:106-122` with `policy.ts:257`: `hasSensitiveTerm` still takes ADR-0010's `{locale: {key: text}}` shape, and the policy wraps each string as `{'en-GB': {text}}` to fit it.
- **Fix:** correct the comments, and make `hasSensitiveTerm(text: string)` take a plain string.

### FE-09: Small duplications

- **Severity:** low. **Confidence:** high.
- **Where and what:**
  - Two versions of "every id in a definition": `builder/edit.ts:28-41` and `engine/respondent.ts:26-41`.
  - Three ways of deep-copying: `edit.ts:26` (JSON), `text.ts` (`structuredClone`) and `formula.ts:63` (JSON).
  - The ranking of data classes is copied by hand in `server/forms/responses.ts:148` instead of using the order of `DATA_CLASSES`.
  - `text.ts:260`: the translation key `item:<q>.rule:<rule>` collides if a question has two rules with the same name.
- **Fix:** export one `idsOf(def)` and one ranking of classes; key rule messages by index.

### Checked and found sound

- **Evaluation** (`evaluate.ts`): hidden answers are removed before storing; the server stores only its own `answers`; routes only go forward; entries are capped.
- **Money and sharing**: money arithmetic is exact (`values.ts`); `publicDefinition` and `withoutWorkflow` are used on the public GET; `localise` drops the translations.
- **Second approval**: it fires for a lowered data class, a new group, a new ending and the Welsh asking text (verified).
- **Body caps**: `routes.ts` body limits match the stated caps.

## 4. Suggested GitHub issues

### FIX

1. **Forms policy: refuse engine features the platform does not run.** Add `feature-not-supported` for marking and answer keys, review panels, non-staff moves, outcome actions, and fact and attribute operands. Add a test for each. Closes the gap where a published form can show stages or moves that never work (FE-01).
2. **Forms policy: a minimum data class per question type.** Text and "Other" at least `free-text`; email, phone and address at least `personal`. Make the builder offer only classes at or above the minimum, and fix the `blankQuestion` defaults. This is needed before plan 22 keys encryption on the class (FE-02).
3. **Forms policy: a length ceiling on text answers, and second approval for changes to what a question collects.** Require `maxLength` within a cap per purpose. Add `multiple`, `scale` and `validation` to `shape()`, with tests (FE-05, FE-07).
4. **P4 permissions: make every grant reachable.** Trustees need to see a pending version to approve it, and `decide` must work without `move`. Check the chair's read access against the purpose readers. Add a test that every permission reaches a route (FE-03; fold into the plan 05.4 work).
5. **Trim the forms engine to Kinmeet's needs (ADR-0011 amendment).** Remove marking, review panels with tallies, system and submitter moves, facts and attributes, record and file questions, and the free regex. Move `cases.ts` to `tests/`. Delete the tests that go with the removed code (FE-04, FE-06).
6. **Tidy forms comments and helpers.** Fix the stale comments in FE-08. Make `hasSensitiveTerm` take a string. Share one id collector and one data-class ranking (FE-08, FE-09).

### KEEP

No issues needed for routes, nav, pages, settings, figures, seeds, purposes, the builder's formula and problem helpers, or the small shared files.

### REWRITE

None.
