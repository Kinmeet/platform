# M0 audit: app slice

Scope: `app/` (pages, layouts, middleware, composables, utils, components including `components/forms` and `components/forms/builder`, `assets/css`), `i18n/locales/`, `public/`, and tests in `tests/nuxt`, `tests/unit/app` and `tests/unit/i18n`. Main at 40efd77. All 15 test files in the slice pass (1,156 tests, `bunx vitest run tests/nuxt tests/unit/app tests/unit/i18n`); `bun run check:copy` passes.

## 1. Overall judgement

The Vue code is better than "written quickly" suggests. It is consistent, careful about accessibility (focus after every move and remove, live regions, `lang` on author text, named groups, keyboard alternatives to dragging), keeps every string in i18n, keeps personal data in memory only (no `localStorage`, `sessionStorage` or IndexedDB anywhere), and has behaviour-level tests written from the user's side. The problems are mostly at the edges. (a) The public forms do not do what the plan promises without JavaScript, and say hello's "call 999" guidance sits below the form instead of above it. Both are named go-live conditions. (b) The 2,200 lines of CSS are two styling systems fighting each other. The old hand-rolled stylesheet is unlayered, so it beats Tailwind and Nuxt UI utilities on `fieldset`, `legend`, `label`, `ul`, `p` and headings. Issue #192 was already one symptom, and roughly 550 lines belong to the removed ADR-0010 screens and are now dead. (c) The admin screens do not handle an ended session: the server says `signed_out`, the client only knows `unauthenticated`, and there is no sign-out button anywhere. (d) Several builder components are 450 to 600 lines because they are a switch over many panels or repeat the same row markup four times. They need splitting, not redesigning. Nuxt UI is genuinely used on every screen built since ADR-0013. The older public pages still use their own `.button`, `.patch` and `.tag` CSS, which ADR-0013 allows for now, but `UApp` is missing. No module needs a rewrite.

## 2. Verdicts

| Module                                                                                                                                                                                                     | Verdict | Reason                                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| App shell: `app.vue`, `layouts/*`, `error.vue`, `middleware/form-pages.global.ts`, `composables/useSiteHead.ts`, `SkipLink`, `SiteHeader`, `SiteFooter`, `SiteWordmark`, `WaveDivider`, `HeroIllustration` | FIX     | Sound and small. `UApp` is missing, and there is no sign-out anywhere in the admin shell.                                                                                            |
| Public content pages: `index.vue`, `roles/[role]/index.vue`, `all-ages-promise.vue`, `accessibility.vue`, `how-we-handle-data.vue`, `sign-in.vue`, `RoleNextSteps`                                         | KEEP    | Clean, server-rendered, everything through i18n, 404 until published. Nits: the role page re-implements `requirePublishedRole`, and the privacy notice hard-codes its rows (APP-08). |
| `pages/say-hello.vue`                                                                                                                                                                                      | FIX     | The danger/999 note and the "what happens to your message" note are rendered after the form, but the plan requires them above it.                                                    |
| `components/forms/FormsPage.vue`, `pages/f/[slug].vue`, `pages/roles/[role]/apply.vue`                                                                                                                     | FIX     | Client-only form. The `noscript` text offers no email alternative, and the plan 6.6 no-JS route has silently gone.                                                                   |
| `components/forms/FormsFill.vue`                                                                                                                                                                           | FIX     | Good page/route/focus logic, but it is not a `<form>` (Enter does nothing). The error summary is both `role="alert"` and focused.                                                    |
| `components/forms/FormsFillQuestion.vue`                                                                                                                                                                   | FIX     | Address and date-time parts share one `id` (from `UFormField`), and a name question can't carry `autocomplete`.                                                                      |
| `components/forms/FormsText.vue`                                                                                                                                                                           | KEEP    | Text-only rendering of admin text, exactly as the rule requires.                                                                                                                     |
| `components/TurnstileCheck.vue`, `utils/turnstile.ts`                                                                                                                                                      | KEEP    | Careful single-flight token logic, unit tested. Stale comments only.                                                                                                                 |
| `composables/useFormDraft.ts`                                                                                                                                                                              | KEEP    | Debounced save with a revision check, merged undo steps and no lost edits. Covered through `admin-forms.test.ts`.                                                                    |
| `pages/admin/index.vue`, `pages/admin/forms/index.vue`                                                                                                                                                     | FIX     | Refusal codes are looked up without a fallback, and `signed_out` has no key, so the raw key is shown.                                                                                |
| `pages/admin/forms/[id]/index.vue`                                                                                                                                                                         | FIX     | The page logic is right. Providing the draft through a `Proxy` is opaque. Same refusal and sign-out gaps.                                                                            |
| `builder/FormsBuilderOutline.vue` (577 lines)                                                                                                                                                              | FIX     | The same pick/up/down/remove row is written out four times. Extract a row component.                                                                                                 |
| `builder/FormsBuilderDetails.vue` (594 lines)                                                                                                                                                              | FIX     | A seven-way `v-if` over panels (form, page, question, group, content, ending, nothing). Split it into one panel per kind.                                                            |
| `builder/FormsBuilderStages.vue` (451 lines)                                                                                                                                                               | FIX     | Moving a stage announces the wrong stage. Workflow-editing logic lives in the component instead of `shared/forms/builder/edit`.                                                      |
| `builder/FormsBuilderCondition.vue`, `FormsBuilderCalculation.vue`, `FormsBuilderRules.vue`, `FormsBuilderSettings.vue`, `FormsBuilderTranslations.vue`                                                    | KEEP    | Reasonable size and shape. Small duplication nits (APP-13).                                                                                                                          |
| `builder/FormsBuilderPublish.vue`                                                                                                                                                                          | FIX     | Flushing before publishing is correct, but the refusal text has no fallback (APP-03).                                                                                                |
| `pages/admin/forms/[id]/responses.vue` (498 lines)                                                                                                                                                         | FIX     | Correct and audited by the server, but it holds four features: the list, one response, the actions and the export. It also has the export download nit (APP-16).                     |
| `utils/forms-export.ts`, `utils/visible-text.ts`, `utils/forms-answers.ts`, `utils/forms-logic.ts`, `utils/focus.ts`, `utils/roles.ts`                                                                     | KEEP    | Small and pure. Formula injection and bidi controls are both handled. `forms-answers` and `forms-logic` have no direct unit tests.                                                   |
| `assets/css/*` (2,202 lines)                                                                                                                                                                               | FIX     | About 550 dead lines. The unlayered legacy CSS overrides Tailwind and Nuxt UI utilities.                                                                                             |
| `i18n/locales/en-GB.json`                                                                                                                                                                                  | KEEP    | The copy check is clean, nearly every key is used, and the text is British and plain. It is missing `signed_out` and `sign_in_unavailable` refusals (APP-03).                        |
| `public/`                                                                                                                                                                                                  | KEEP    | Only the two OFL licence files.                                                                                                                                                      |
| Tests (`tests/nuxt`, `tests/unit/app`, `tests/unit/i18n`)                                                                                                                                                  | FIX     | They test behaviour, not implementation, and are good. Gaps: no test for an ended session, no direct `useFormDraft` race tests, nothing that catches the CSS cascade problem.        |

Counts: KEEP 9, FIX 13, REWRITE 0.

## 3. Findings (most severe first)

### APP-01: Say hello puts the "call 999" guidance below the form

- Severity: high. Confidence: high.
- Where: `app/pages/say-hello.vue:17-33` fills `FormsPage`'s `#after` slot, which `app/components/forms/FormsPage.vue:216` renders after the whole form (`<slot name="after" />`, after `</ClientOnly>`).
- What is wrong: plan 06 §6.3 says "Disclosure guidance above the form (go-live condition 2)". Today, on a phone, a young person has to scroll past every question and the Send button before reading "If someone is in danger, call 999" and how a disclosure is handled.
- Fix: add a `#before` slot to `FormsPage`, rendered under the `h1`, and move both notes into it, or at least the danger note (the plan's `EmergencyBanner`). Add an e2e assertion that the danger note comes before the first field in document order.

### APP-02: No-JS behaviour of public forms falls short of plan 6.6, and nothing records the change

- Severity: medium. Confidence: high.
- Where: `app/components/forms/FormsPage.vue:171-175` (`<noscript>` plus `<ClientOnly>`), and `i18n/locales/en-GB.json:213` (`forms.fill.noscript`).
- What is wrong: plan 6.6 says every form posts as a normal HTML form, and that the Turnstile fallback text points to email ("you can also email hello@"), which is on the go-live list. Now the whole form is client-only (ADR-0013's inline-style workaround), and the no-JS text only says "turn JavaScript on or use another browser". It offers no alternative route, and no ADR records dropping the plan's no-JS submission.
- Failure scenario: someone on a locked-down school or library device, or a slow phone that blocks scripts, cannot say hello or apply at all, and is told nothing else to do.
- Fix: put the plan's email alternative into `forms.fill.noscript` once the role address exists (it can wait on the domain decision like the privacy notice's `address`). Record in ADR-0013 or ADR-0011 that public forms need JavaScript (Turnstile needs it anyway), so that plan 6.6 is formally amended, not silently skipped.

### APP-03: An ended admin session shows a raw key or a "try again" loop, never "sign in again"

- Severity: medium. Confidence: high.
- Where: the server sends `{ error: 'signed_out' }` (`server/utils/admin/guard.ts:66`, `server/utils/auth/actor.ts:51`) and `sign_in_unavailable` (`guard.ts:40,58`). The client only has `forms.builder.refusals.unauthenticated` (`en-GB.json:510`) and looks codes up without a fallback: `app/pages/admin/forms/index.vue:112,173`, `app/pages/admin/forms/[id]/index.vue:250`, `app/components/forms/builder/FormsBuilderPublish.vue:61`. In `useFormDraft.ts:55` any unknown code becomes `failed`.
- Failure scenario: an admin's session ends (12-hour sensitive-role sessions) while they edit. The auto-save gets a 401 `signed_out`, the bar says it could not save with a Try again button, and every retry fails the same way with no link to sign in. On the forms list, a 401 shows the literal text `forms.builder.refusals.signed_out`. On the responses page, `refusalText` falls back to the generic "failed".
- Fix: rename the key to `signed_out` (or map it), add `sign_in_unavailable`, and give the signed-out alert a sign-in link carrying `next` (the step-up flow already does this: `responses.vue:88`). Move the lookup-with-fallback (`refusalText`, `responses.vue:92`) into one shared helper used by every admin screen. Add a nuxt test for a 401 on save and on list.

### APP-04: The legacy CSS is unlayered and silently beats Tailwind and Nuxt UI utilities

- Severity: medium. Confidence: high for the mechanism, medium for each visual effect (not rendered).
- Where: `app/assets/css/main.css:13-35` (the comment says "Our own files below are not in a cascade layer, so they win over Tailwind's layered rules"), plus element rules in `app/assets/css/forms.css:3-73` (`input, select, textarea, button`, `label`, `fieldset`, `legend`) and `app/assets/css/base.css:23-58` (`h1`-`h4`, `p, ul, ol, dl, dd { margin: 0 }`).
- What is wrong: unlayered declarations win over every layered one, whatever the specificity. Any utility class on those elements is therefore dead:
  - `FormsFill.vue:356-361`: the repeating-group entry `<fieldset class="... rounded-lg border border-default p-4">` loses its border and padding to `fieldset { border: 0; padding: 0 }`.
  - `FormsFill.vue:364`: the entry legend loses `pe-12` and `text-sm` to `legend { padding: 0; font-size: … }`, so the absolutely placed remove button can sit over it.
  - `FormsFill.vue:283`: `ul.mt-2` loses its margin.
  - The `text-2xl`/`text-xl`/`text-lg` classes on headings in `FormsPage`, `FormsFill` and `say-hello` do nothing.
  - `label { font-weight: bold }` makes every Nuxt UI radio and checkbox option label bold.
    Issue #192 (white text on the browser's grey button, worked around in `[id]/index.vue:18-19,311-312`) is the same class of problem, made worse by leaving out preflight.
- Fix: import the legacy files into a layer below utilities, for example `@import './base.css' layer(base);` and `@import './forms.css' layer(components);` (or one `legacy` layer declared before `utilities`). Then delete element rules nothing needs. Add a Playwright screenshot or computed-style check on a repeating group.

### APP-05: About 550 lines of dead CSS from the removed ADR-0010 screens

- Severity: medium (maintainability). Confidence: high (class usage checked against every `.vue` and `.ts` file under `app/`, allowing for template-built class names such as `wave--${tone}`).
- Where:
  - `app/assets/css/apply.css` (321 lines): 40 of its 44 classes are unused (`apply-*`), and the rest are false matches on words.
  - `app/assets/css/hello.css` (78 lines): every `hello__*` class is unused.
  - `app/assets/css/forms.css`: `.field`, `.input`, `.hint`, `.error-message`, `.choice*`, `.fieldset--error`, `.error-summary*` and `.answers` are unused, about 150 lines. Only `.turnstile*` and the harmful element rules (APP-04) are live.
  - `app/assets/css/components.css`: `.button--ghost`, `.button--green`, `.patch--flat`, `.sticker--meadow`, `.eyebrow`, `.tag--ok`, `.tag--warn`, `.tag--off` and `.tag--group` are unused.
  - `app/assets/css/base.css:122`: `.visually-hidden` is unused (Tailwind's `sr-only` is used instead).
- Fix: delete them in one PR. Move `.turnstile*` next to `TurnstileCheck` (or switch it to utilities). This takes the CSS from 2,200 lines to about 1,650 with no visual change.

### APP-06: No way to sign out of the admin screens

- Severity: medium. Confidence: high.
- Where: `server/api/auth/sign-out.post.ts` exists, but nothing in `app/` or `i18n/` links to it (searched for `sign-out`, `signout` and `sign_out`). The admin pages use the public `default` layout (`app/pages/admin/*`), which has no admin bar.
- Failure scenario: a volunteer reads safeguarding-relevant responses on a shared or family computer and closes the tab. The session stays valid until it expires.
- Fix: add a small admin layout (with `noindex` set once, not per page) with the signed-in role and a Sign out `<form method="post" action="/api/auth/sign-out">`. Test it in `admin-signed-in.spec.ts`.

### APP-07: The public form is not a `<form>`

- Severity: low-medium (accessibility and usability). Confidence: high.
- Where: `app/components/forms/FormsFill.vue:235-442`. The fields and buttons sit in `div`s, and Continue/Send is a `UButton @click="next"` (`:426-438`).
- What is wrong: pressing Enter in a text field does nothing. Screen readers get no form landmark or forms-mode cue. Browsers' autofill heuristics work less well. The better-accessibility checklist asks for "a real `<form>`".
- Fix: wrap the asking state in `<form novalidate @submit.prevent="next">` and make the primary button `type="submit"`. Back stays `type="button"`.

### APP-08: The privacy notice can't keep up with forms built in the builder

- Severity: medium (privacy, before go-live). Confidence: high.
- Where: `app/pages/how-we-handle-data.vue:39-47` hard-codes the rows `hello`, `trustee` and `turnstile`.
- What is wrong: plan 06 §6.3 says "How we handle data" is generated from `purposes.ts` and "cannot drift from code". With ADR-0011, an admin can open a new `/f/<slug>` form for any purpose in the registry, and the notice won't list it. The page is unpublished, so this is not live yet.
- Fix: before the notice is published, build the "what we collect / why / how long" rows from `shared/privacy/purposes.ts` (each purpose's i18n description, retention and readers). Keep the hand-written P9 prose around them.

### APP-09: Address and date-time parts get duplicate ids

- Severity: low. Confidence: high (read in `node_modules/@nuxt/ui/dist/runtime/composables/useFormField.js`: every `UInput` inside one `UFormField` takes the field's `inputId`).
- Where: `app/components/forms/FormsFillQuestion.vue:224-238` (date and time) and `:366-379` (five address inputs), all inside one `UFormField` (`:169`).
- What is wrong: five `<input>`s share one `id`. For date-time, the field label's `for` lands on the first match, so the time input is named only by its `aria-label`. That works, but the duplicate ids break the WCAG 4.1.1 legacy check, and they break any `getElementById` (the error summary uses `answer-*` ids on wrappers, so it is not affected today).
- Fix: give each part an explicit `:id="\`${uid}-${part}\`"`and a`<label :for>`, or render address and date-time outside `UFormField` with their own error and help wiring.

### APP-10: Moving a stage announces the wrong stage

- Severity: low. Confidence: high.
- Where: `app/components/forms/builder/FormsBuilderStages.vue` `shiftStage`. `apply(...)` runs first, and only then does `stageName(workflow.value?.stages[index], index)` read the new order.
- Failure scenario: moving "Approved" up says "In review moved".
- Fix: take the name before `apply`, as `shiftPage` in `FormsBuilderOutline.vue:170-177` does.

### APP-11: `UApp` is missing

- Severity: low. Confidence: high.
- Where: `app/app.vue:6-13`, and `app/error.vue`. Nothing in `app/` uses `UApp`.
- What is wrong: this is core rule 1 of the nuxt-ui skill. Without it, Nuxt UI's own strings (such as `UInputNumber`'s increment and decrement names, and `USelectMenu`'s empty and search text) use its default `en` locale, not the site's i18n, so they will never become Welsh. Tooltips, toasts and `useOverlay` are not available either.
- Fix: wrap `NuxtLayout` in `<UApp :locale="…">`, mapped from `@nuxtjs/i18n`'s locale (Nuxt UI ships `en` and `cy`). Check first that `UApp` adds no inline styles server-side, given the CSP.

### APP-12: Builder and response components are too big for one job each

- Severity: low (maintainability). Confidence: high.
- Where:
  - `FormsBuilderDetails.vue` (594 lines): seven `v-if` panels sharing one `edit` helper.
  - `FormsBuilderOutline.vue` (577 lines): the pick/up/down/remove row is written out at `:281-327`, `:330-375`, `:380-425` and `:517-564`.
  - `responses.vue` (498 lines): list, reader, stage moves, hand-over, deletion and export.
  - `FormsBuilderStages.vue` (451 lines): workflow mutations such as `freshKey`, `keepReason` and the starter workflow sit in the component.
- Fix:
  - Details: `FormsBuilderFormDetails`, `…PageDetails`, `…QuestionDetails`, `…GroupDetails`, `…EndingDetails` and `…ContentDetails`, each taking the shared edit helper from a small composable.
  - Outline: an `OutlineRow` component with `name`, `type`, `count`, `canUp`, `canDown`, `canRemove` and events.
  - Responses: `ResponsesList`, `ResponseReader`, `ResponseActions` and `ResponsesExport`.
  - Stages: move the workflow edits into `shared/forms/builder/edit.ts` next to the other edit functions, where they can be unit tested without a DOM.
    Keep the existing nuxt tests as the safety net. They test from the outside, so they should survive the split.

### APP-13: Small duplications and leftovers

- Severity: low. Confidence: high.
- Where and fix:
  - "Today in the UK" through the `'en-CA'` trick is written three times: `FormsPage.vue:144`, `admin/forms/[id]/index.vue:213`, `forms-export.ts:141`. Move it to one `ukToday()` in `shared/`.
  - `roles/[role]/index.vue:10-14` re-implements `requirePublishedRole` from `app/utils/roles.ts`.
  - `FormsBuilderCondition.vue:26` `MOST_DEPTH = 3` copies `DEFAULT_LIMITS.conditionDepth` (`shared/forms/engine/types.ts:475`). Import it.
  - `FormsBuilderCondition.vue` uses the literal `'other'` where `FormsFillQuestion` imports `OTHER`.
  - `FormsBuilderOutline.vue:99-103` swaps a row's two questions by cloning inline, when every other move uses a `shared/forms/builder/edit` function.
  - `admin/forms/[id]/index.vue:152-155` provides the draft as a `Proxy` over a `shallowRef`, so children get `undefined` members while the draft is reloading. Providing the `shallowRef` itself (children read `draft.value`) is plainer and typed.
  - Stale comments: `TurnstileCheck.vue:4` ("say hello and apply step 4") and `utils/turnstile.ts:162` ("`hello` or `apply`") describe the ADR-0010 forms.

### APP-14: The error summary is both `role="alert"` and focused

- Severity: low. Confidence: medium.
- Where: `FormsFill.vue:271-277` (and the problem box in `FormsPage.vue:254-259`).
- What is wrong: moving focus to a live alert makes many screen readers read it twice. GOV.UK's pattern, which plan 6.5 cites, focuses the summary without `role="alert"`.
- Fix: drop `role="alert"` and keep `tabindex="-1"` plus focus. Keep `role="alert"` only where focus does not move.

### APP-15: A name question can't ask for `autocomplete`

- Severity: low. Confidence: high (`grep autocomplete shared/forms` finds nothing).
- Where: `FormsFillQuestion.vue:184` (`text.short` has no `autocomplete`).
- What is wrong: WCAG 1.3.5 (Identify Input Purpose) applies to fields about the user. Say hello's "what to call you" and the applications' name fields can't declare `autocomplete="name"` or `given-name`. Email (the respondent item), phone and address already do.
- Fix: add an optional `autocomplete` hint to the question definition, limited to a small allowed list (`name`, `given-name`, `family-name`, `nickname`), in the engine slice. Then pass it through.

### APP-16: The export file's object URL is revoked straight after the click

- Severity: low. Confidence: medium.
- Where: `responses.vue` `exportAll`: `link.click(); URL.revokeObjectURL(link.href)`, with the anchor never attached to the document.
- What is wrong: some browsers start the download after the click handler returns, so an immediate revoke can cancel it. That would leave an audited export with no file.
- Fix: attach the anchor, click, remove it, and revoke in a `setTimeout(…, 0)` or later.

### APP-17: Answers are lost without warning when someone leaves a public form

- Severity: low. Confidence: high.
- Where: `layouts/focused.vue:24-26` (the Leave link, whose label does say "answers won't be kept"), and `FormsPage.vue`, which has no `beforeunload` handler while answers exist.
- Fix: warn on `beforeunload` while `answers` is non-empty and not yet sent. That matches the builder (`[id]/index.vue:84-87`).

## 4. Suggested GitHub issues

### FIX

1. **Put say hello's safety notes above the form (go-live condition 2)**
   Add a `#before` slot to `FormsPage`, rendered under the title. Move the "If someone is in danger, call 999" note and "What happens to your message" into it. Add an e2e check that the danger note comes before the first field.

2. **Say what to do when a form can't run without JavaScript, and record the decision**
   Change `forms.fill.noscript` to name the email alternative once the role address exists (plan 6.6, go-live list). Amend ADR-0013 or ADR-0011 to record that public forms need JavaScript, replacing plan 6.6's HTML-post route.

3. **Handle an ended admin session: `signed_out` and `sign_in_unavailable` refusals with a sign-in link**
   Add the keys, and one shared `refusalMessage(code)` helper with a fallback, used by the forms list, the builder, publishing and the responses screens. Show a sign-in link carrying `next`. Test a 401 on save and on list.

4. **Add an admin layout with Sign out**
   A layout for `/admin/**` with the role signed in, a Sign out form posting to `/api/auth/sign-out`, and `noindex` set once. Cover it in `admin-signed-in.spec.ts`.

5. **Put the legacy CSS in a cascade layer below Tailwind utilities**
   Import `base.css`, `components.css`, `forms.css` and the page files into `layer(base)` or `layer(components)`, so utilities and Nuxt UI win. Remove the workaround from #192. Add a visual or computed-style check on a repeating-group entry and on a radio label.

6. **Delete the CSS left from the ADR-0010 forms**
   Remove `apply.css`, `hello.css`, the unused parts of `forms.css` and `components.css`, and `.visually-hidden`. Move `.turnstile*` beside `TurnstileCheck`. About 550 lines, with no visual change.

7. **Make the public form a real `<form>`, and fix the error summary announcement**
   Wrap `FormsFill`'s asking state in `<form novalidate @submit.prevent>`, so Enter continues. Drop `role="alert"` from the focused error summary. Add a nuxt test that Enter in a text field advances.

8. **Give address and date-time parts their own ids and labels**
   Stop the five address inputs and the two date-time inputs sharing `UFormField`'s id. Each gets its own id and `label for`. Extend `forms-fill.test.ts`.

9. **Split `FormsBuilderDetails` into one panel per kind**
   Form, page, question, group, content and ending panels, with a shared `useBuilderEdit()`. No behaviour change, and `admin-forms.test.ts` stays green.

10. **Extract an outline row component from `FormsBuilderOutline`**
    One `OutlineRow` for the pick, up, down and remove controls used by pages, items, inner questions and calculations. Also move the pair swap into `shared/forms/builder/edit.ts`.

11. **Move workflow edits into `shared/forms/builder/edit.ts`, and fix the stage move announcement**
    `freshKey`, `keepReason`, the starter workflow and the stage and move edits become pure functions with unit tests. `shiftStage` should name the stage that moved.

12. **Split the responses screen**
    `ResponsesList`, `ResponseReader`, `ResponseActions` and `ResponsesExport`. While there, attach the download anchor and delay the revoke.

13. **Wrap the app in `UApp`, with the site locale**
    Map the i18n locale to Nuxt UI's `en` and `cy` locales, so built-in control text follows the site. Confirm there are no inline styles in server HTML.

14. **Build the privacy notice's data rows from `purposes.ts`**
    Before publishing `/how-we-handle-data`, build the collected / why / how-long rows from the registry, as plan 6.3 says, so new builder forms are always covered.

15. **Small tidy-ups in the app slice**
    - One `ukToday()` helper.
    - The role page uses `requirePublishedRole`.
    - Import `DEFAULT_LIMITS.conditionDepth` and `OTHER`.
    - Provide the draft `shallowRef` instead of a `Proxy`.
    - Fix the stale Turnstile comments.
    - Warn before leaving a public form that has unsent answers.
    - Add unit tests for `forms-answers.ts` and `forms-logic.ts`.

### Engine slice (for the forms-engine reviewer)

16. **Let a short-text question declare an `autocomplete` purpose**
    An optional, allow-listed `autocomplete` (`name`, `given-name`, `family-name`, `nickname`) on `text.short`, passed through by `FormsFillQuestion` (WCAG 1.3.5).
