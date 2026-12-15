# 17 Testing and quality

[Back to the index](00-index.md)

## 17.1 Test layers

```mermaid
flowchart TB
  U[Unit: Vitest, pure functions, Zod schemas, crypto known-answer vectors] --> WT[Worker tests: @cloudflare/vitest-plugin with real D1, KV, R2, queues in Miniflare]
  WT --> MIG[Migration tests: apply all, then check triggers, CHECKs, data copies]
  MIG --> E2E[End to end: Playwright against a Preview, with axe on every page]
  E2E --> SMK[Smoke: staging after deploy, live after release]
```

## 17.2 Rules that are tests

| Rule                                                  | Test                                                                                                                                                                          |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No third-party requests (firm rule 1)                 | Playwright records every request on every public page; any host other than our origin fails, except `challenges.cloudflare.com` on form pages                                 |
| Terminology (firm rule 4)                             | Copy check over locale files, admin seed text and Markdown docs: banned terms list                                                                                            |
| No personal data in fixtures (firm rule 2)            | Fixture lint: emails must be `@example.test`, names from a fake list                                                                                                          |
| Every route checks permissions                        | Route scanner: each server handler under `/api/admin`, `/api/portal`, `/api/safeguarding` must call `requirePermission`; plus a matrix test calling every route as every role |
| Every personal-data table has retention               | Migration scan + registry test (section 4.12)                                                                                                                                 |
| How we handle data page matches code                  | Snapshot from `purposes.ts`                                                                                                                                                   |
| Safeguarding plaintext never reaches the server (M2c) | E2E with a canary secret; Worker test asserts no stored row or log contains it                                                                                                |
| Interim store hand-over                               | insert, verify, delete in one flow; failure leaves the source intact                                                                                                          |
| Audit before open                                     | Test that a failed audit write blocks the read                                                                                                                                |
| Headers                                               | Every response has CSP with nonce and the full header set                                                                                                                     |
| Accessibility                                         | axe zero violations; keyboard path tests for each form                                                                                                                        |
| No JS fallback                                        | E2E with JavaScript off for every public read page and form post                                                                                                              |

## 17.3 Test data

Seed script (`scripts/seed.ts`) builds made-up groups, people, forms and submissions for local and staging. Never copied from live. Staging is reset from seed on demand.

## 17.4 Quality gates

- CI must be green to merge; no test may be skipped, disabled or weakened (firm rule 8).
- Coverage target: 90% lines on `server/safeguarding`, `server/vault`, `shared/forms`, `shared/auth`, `server/tasks/retention`; 70% overall. Coverage is a guide, not a gate, except for those modules.
- Performance budget: public pages under 100 KB of JavaScript compressed, LCP under 2.5 s on a mid-range phone (checked with Lighthouse in CI on the Preview).
- Each milestone ends with a review: founder walk-through, accessibility manual pass, security checklist.
