# M0 audit: quality review of the platform code (15 December 2026)

[Back to the plan index](../00-index.md) · Detailed reports: [forms engine](forms-engine.md), [server](server.md), [app](app.md), [infrastructure and docs](infra.md)

Reviewed `Kinmeet/platform` at `main` 40efd77 (after #195). Per D-02 this was a genuine quality review of every module, not only a check against the plan. Four independent reviewers each took one slice and checked their findings against the code. The high findings were then checked again.

## Verdict in one paragraph

The code is better than feared. It is careful, consistent and well tested: lint, formatting, the copy check, type checks and all 1,766 unit tests pass, and the tests check behaviour rather than internals. **Nothing needs rewriting.** The security core (sign-in through Kinmeet mail, sessions, the admin guard, headers and CSP, the body limit, Turnstile, rate limiting, the safeguarding encryption) is sound. The problems are of three kinds: **flows that don't join up** (a disclosure passed to safeguarding goes into a store nothing can read; a trustee can't see the change they are asked to approve), **leftovers** from the old forms engine and from Cloudflare Access (about 550 lines of dead CSS, a dead email sender, stale docs, unused NuxtHub and Drizzle), and **size**: the forms engine carries about 1,000 to 1,300 lines of features Kinmeet never uses. None of the problems is exposed on live today, because no form is open there (checked: `/api/f/hello` answers 404 on `kinmeet.org.uk`).

## Totals

| Slice                                     | Keep   | Fix    | Rewrite   | High  | Medium | Low    |
| ----------------------------------------- | ------ | ------ | --------- | ----- | ------ | ------ |
| Forms engine and shared code              | 13     | 11     | 0         | 0     | 5      | 4      |
| Server, sign-in, safeguarding, migrations | 12     | 9      | 0         | 2     | 4      | 8      |
| App, pages, components, CSS, copy         | 9      | 13     | 0         | 1     | 6      | 10     |
| Infrastructure, CI, hooks, docs           | 10     | 19     | 1 (a doc) | 0     | 9      | 6      |
| **All**                                   | **44** | **52** | **1**     | **3** | **24** | **28** |

The only "rewrite" is `docs/deploys.md`, which is an old migration checklist rather than a deploy guide.

## Must fix before any public form opens on live

These join the go-live conditions (21.3), with D-43's standard-tier encryption.

1. **SRV-01 (high).** "Pass to safeguarding" moves a disclosure into the encrypted store, but no route or page can read it (the lead's view went with the old engine in #194), and nobody is told. Build the lead's view behind `safeguarding.read` with a fresh passkey check, or block hand-over until it exists. Open issue #93.
2. **SRV-02 (high) and FE-03.** A trustee holds the second-approval permission but can't load the form, so a change that needs a second approver stalls. Some other grants can't be used either (`submissions.decide` without `move`, the chair's reads). Part of the P4 roles work (#165).
3. **SRV-03 (medium).** The "different person" rule compares only the last editor, so someone holding two roles can approve their own change after anyone else's small save.
4. **SRV-04 (medium).** Safeguarding item ids are the response id in clear, linking a concern to its history in the audit log (plan 09.4 must-fix; #117).
5. **APP-01 (high).** On say hello, the "if someone is in danger, call 999" note is shown after the form, not above it (go-live condition 2).
6. **FE-01 and FE-02 (medium).** The forms policy only checks question types, so a form can be published with engine features the server never runs (responses wait for ever). Questions have no minimum data class, so a free-text answer can be marked "public"; plan 22 will base encryption on that class.
7. **INF-01 (medium).** Live is still public at `platform.kinmeet.workers.dev`, and staging config still binds the old `kinmeet-preview` resources.
8. **INF-03 (medium).** The Bash hook's secret-file guard can be bypassed with a `-b` or `-t` flag (reproduced). A safety net, not the control, but cheap to close.

## Other notable findings

- **D-14 isn't built (INF-02).** Every page sends `noindex`; there are no rules for `/f/*`, `/admin`, `/api`. Indexing has to switch on at run time, because live and Previews share one build.
- **NuxtHub and Drizzle are unused (INF-04).** Every query is raw, bound `env.DB.prepare`; nothing imports `hub:db` or `drizzle-orm`, yet the project carries NuxtHub's config and checks. A decision for the founder.
- **Licence docs contradict D-49 (INF-05).** `NOTICE.md`, the README, CLAUDE.md, the handbook and `package.json` still say "not licensed"; plan 03 still says "no AGPL code". No `LICENSE` file.
- **Public forms need JavaScript (APP-02).** Plan 6.6 promised a no-JS route and an email alternative; neither exists and no ADR records dropping them. Turnstile needs JavaScript anyway.
- **CSS (APP-04, APP-05).** The old stylesheet sits outside the cascade layers, so it beats Nuxt UI and Tailwind on common elements (the cause of #192); about 550 lines are dead.
- **No sign-out button, and an ended session shows a raw text key (APP-03, APP-06).**
- **Retention gaps (SRV-06, SRV-10).** Opening and closing dates and the response cap can't be set, so the "round close" backstop never applies; response lists show rows past their deletion date and stop at 500 without saying so.
- **Dead code (SRV-07, SRV-09).** The whole email sender has no caller since #194, plus `readAdminJson` and old retention helpers.
- **CI (INF-06).** About half of plan 17.2's checks exist. Missing: route-permission scanner, retention registry test, fixture lint, copy check on docs and seeds, JavaScript-off tests, coverage thresholds.
- **Review bot (INF-09).** Whoever runs `review-verdict.yml` can approve as any persona, including the PR's own author. No CODEOWNERS on infrastructure paths.
- **Engine size (FE-04).** Quiz marking, review panels with tallies, automatic and submitter moves, facts and attributes, record and file questions and the free regex rule are unused. Calculations and repeating groups stay (expense claims need them). Trim with an ADR-0011 amendment.

## Plan 19.1 against reality

| 19.1 row                                 | Reality on 15 December                                                                          |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Worker, Workers Builds, Previews         | Keep. But `workers_dev` is on and `env.staging` is stale (INF-01)                               |
| Entry body guard, nonce CSP and headers  | Keep (verified)                                                                                 |
| Access JWT middleware                    | Gone; replaced by OIDC sign-in (ADR-0012), which is sound. Keep                                 |
| NuxtHub, Drizzle, migrations             | Migrations keep; NuxtHub and Drizzle unused (INF-04). Conventions check (15.1) missing (SRV-14) |
| Forms engine phase A, builder phase B    | Both replaced by the ADR-0011 engine. Fix: trim and tighten the policy                          |
| `hello_messages`, `applications` tables  | Removed in #194 (done)                                                                          |
| Interim safeguarding store               | Crypto keep; no reader (SRV-01), ids not HMAC'd (SRV-04)                                        |
| Retention job                            | Keep; registry model not yet (SRV-14)                                                           |
| Email log (HMAC)                         | The sender is dead code; the mail port replaces it (SRV-07)                                     |
| `APPLY_ROUND_CLOSES_AT`                  | Gone; nothing replaced it (SRV-06)                                                              |
| `kinmeet-preview` resources, old Workers | Still bound in config (INF-01)                                                                  |

## Recommended order

1. **Now, in parallel:** safeguarding and approvals (SRV-01 to SRV-04, FE-03, P4 roles); forms policy and engine trim (FE-01, FE-02, FE-04 to FE-09); infrastructure, docs and CI (INF-_, D-14, licence); app fixes (APP-_).
2. **Then:** standard-tier encryption and forms phase 5 (D-43), which needs FE-02's data-class floor first. Also the forms server fixes (SRV-06, SRV-10, SRV-11, SRV-13), sequenced around the review-queue branch.
3. **Alongside, larger:** mail chunk 2 (identity: accounts, passkeys on `kinmeet.org.uk`, own-email sign-in), which replaces `server/email/` and builds on the P4 roles.

## Open issues re-triaged

Closed as done or overtaken: #161 (old tables dropped in #194), #105 (Access tokens: Access replaced by ADR-0012), #118 (`APPLY_ROUND_CLOSES_AT` gone; see SRV-06), #62 (duplicate of #58), #142 (D-14 decided; built under the new indexing issue). Folded into new issues: #47 into INF-03, #119 into INF-09, #61 and #139 into INF-08, #84 into the live secrets issue. Kept: #93 (SRV-01), #117 (SRV-04), #165 (P4 roles), #126, #108, #95, #124, #122, #94, #121, #83, #58, #56, #52, #49, #177, #173, #171.
