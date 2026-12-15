# Parallel workstreams after the M0 audit (15 December 2026)

Each stream below is a brief for one thread. All streams share these rules:

- Repo `Kinmeet/platform`. Read `CLAUDE.md`, `.claude/rules/` and the plan in `/mnt/project-files/plan/` (00-index first). The audit is in `/mnt/project-files/plan/m0-audit/` (00-summary.md, then the slice report named in your brief).
- File your own GitHub issues from your slice report's "Suggested GitHub issues" (one PR each), labelled `m0-audit`. Before filing, check the open issues listed in your brief so you don't duplicate them.
- Every PR gets persona reviews (security, privacy and safeguarding, accessibility, tests, then tech lead) with the repo's `.claude/skills`, verdicts recorded as the reviewer bot through `review-verdict.yml` (`docs/runbooks/pr-reviews.md`). The founder merges unless he asks the thread to. Releases to live are the founder's.
- bun, British English, Kinmeet terminology, "the founder" (never a name) in anything public. Non-destructive actions without asking; destructive ones need the founder.
- **Stay in your paths.** Where a change crosses into another stream's paths, message that thread first. `main` needs an up-to-date branch, so merge one PR at a time.
- Tell the "Start building the platform plan" thread when a stream finishes or is blocked.

## 1. Safeguarding hand-over and approvals (urgent; go-live)

Report: `server.md` (SRV-01 to SRV-05), `forms-engine.md` (FE-03). Open issues: #93, #117, #126, #165, #122.

- Build the safeguarding lead's view (SRV-01, #93): list and open routes behind `safeguarding.read` with a fresh passkey check, audited before decrypting, a minimal page, an unread count. Until it exists, hand-over must refuse. Fix the docs and the key-rotation runbook that describe the missing view.
- HMAC the item id and record who handed over (SRV-04, #117). Security plus privacy and safeguarding reviewers.
- Let the second approver see the pending version (SRV-02); refuse an approver who edited any revision (SRV-03); audit withdraw (SRV-11).
- P4 roles (#165, plan 05.4): make every permission grant reachable (FE-03), and a test that every admin handler goes through the permission guard (#122).
- Paths: `server/safeguarding/`, `server/api/admin/safeguarding*`, `app/pages/admin/safeguarding*`, `shared/auth/permissions.ts`, the approve/withdraw parts of `server/forms/store.ts`.

## 2. Forms policy and engine trim

Report: `forms-engine.md` (FE-01, FE-02, FE-04 to FE-09) and `app.md` issue 16 (autocomplete).

- First: the policy refuses engine features the server doesn't run (FE-01); a minimum data class per question type, with builder defaults fixed (FE-02). **Tell stream 4 when FE-02 merges: the standard tier depends on it.**
- Then: length ceilings and second-approval gaps (FE-05, FE-07); trim the engine with an ADR-0011 amendment, moving `cases.ts` to tests (FE-04, FE-06); tidy (FE-08, FE-09).
- Paths: `shared/forms/`, `tests/unit/forms-engine/`, the builder's data-class picker only in `app/components/forms/builder/`.

## 3. Public site and admin app

Report: `app.md` (APP-01 to APP-17). Open issues: #121, #83. Plan 06, M1-1.

- First: safety notes above the say hello form (APP-01); ended-session handling and a sign-out button in an admin layout (APP-03, APP-06); the public form as a real `<form>`, separate ids for address and date-time parts (APP-07, APP-08).
- No-JS (APP-02): record in an ADR that public forms need JavaScript (Turnstile does anyway), and make the `noscript` text name an email alternative. The founder can overrule in review.
- CSS: put the old stylesheet in a cascade layer below Nuxt UI and Tailwind, then delete the ~550 dead lines (APP-04, APP-05). `UApp` with the site locale.
- Split the large builder components and the responses screen (no behaviour change), after streams 1 and 2 have landed their changes to those files, or coordinate.
- Then M1-1 public pages: privacy notice rows built from `purposes.ts` (APP-14), accessibility statement, all-ages promise (hidden until SG-01 is adopted).
- Paths: `app/` (except the safeguarding page), `i18n/`, `app/assets/css/`, `tests/nuxt/`.

## 4. Standard-tier encryption and forms phase 5 (D-43: before any public form opens on live)

Plan 22, D-44 (AES-256-GCM, AES-KW wrapping), D-48. Report: `server.md` (SRV-06, SRV-10, SRV-13, SRV-14).

- Envelope encryption in the Worker for every personal-data column (form answers, respondent address, sessions as needed), keyed by the question's data class. **Wait for stream 2's FE-02 data-class floor before deciding which classes encrypt.** ADR first.
- Forms server fixes in the same files: opening and closing dates and response cap (SRV-06), hide rows past their date and page past 500 (SRV-10), the move race (SRV-13), the audit-log rebuild pattern and the plan 15.1 retention schema test (SRV-14).
- Coordinate with the review-queue thread (branch `platform/173-forms-review-queue`), which is changing `server/forms/responses.ts` now: start with the crypto module and ADR, and touch `responses.ts` after the review queue merges.
- Paths: `server/forms/`, `server/utils/crypto*` (new), `migrations/db/`.

## 5. Mail chunk 2: identity and people

Plan 08 (08.5 chunk 2), 05, D-45, D-47, D-19, D-49. Open issues: #177, #171 (mail fork).

- The platform's own accounts: OIDC provider moved in from the Kinmeet mail fork, accounts, groups, directory, passkeys with RP ID `kinmeet.org.uk`, sign-in with own email for helpers, no helper passes, the public never signs in.
- Depends on stream 1's P4 roles shape; agree it with that thread before building roles. Replaces the dead `server/email/` sender (SRV-07) when sending arrives in chunk 3.
- Needs the AGPL licence change (in stream 6) merged before code is copied from the fork.
- Paths: `server/utils/auth/`, `server/api/auth/`, new `server/identity/`, `migrations/db/`.

## 6. Infrastructure, docs and CI (this thread: "Start building the platform plan")

Report: `infra.md`. M0-2 to M0-5. Relicense as AGPL-3.0 (D-49), D-14 indexing, retire `env.staging` and `workers.dev`, hook bypass, deploy guide rewrite, plan 17.2 CI checks, CODEOWNERS and review-bot hardening, dead server code (SRV-07, SRV-08, SRV-09), copy the plan into `docs/plan/`.
