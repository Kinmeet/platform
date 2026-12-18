# Kinmeet platform: instructions for agents

Kinmeet is a planned UK volunteer-run network of local groups that hold small, free, all-ages meets in parks and public spaces. This repository is its website and platform: one Nuxt app on Cloudflare Workers, with D1, R2 and KV.

Read [docs/handbook.md](docs/handbook.md) before any work. Topic rules live in [.claude/rules/](.claude/rules/) and load automatically. Decisions in the F, SG, S and P documents are made; do not reopen them. A conflict found while building goes to the founder as a question, in the thread that found it, never a silent change.

## Firm rules (non-negotiable)

1. **No tracking, analytics or third-party requests** on any page. The only exception is Cloudflare Turnstile on form pages. A CI test enforces this.
2. **No personal data or secrets** in the repository, issues, PR text, test fixtures or logs. Test data is made up and obviously fake.
3. **Organisers and trustees appear publicly only by role title and community name.** This includes the founder: write "the founder", never a name.
4. **Terminology** in all user-facing text: "all-ages" (never SFW or NSFW), "local group" or "group" (never chapter), "meet" (never moot). Never name or compare other communities. British English everywhere, code comments included.
5. **Encrypted areas** (safeguarding, password vault) are never readable by the server or the developer. Nothing in M2c goes live with real data before the outside security review.
   - **Exception until the M2c sunset (founder, #36 and #95):** handed-over disclosures sit in the `safeguarding_items` table of the main D1, encrypted in the Worker with the `SAFEGUARDING_KEY` secret, so live code can decrypt them. Agents never touch that table on a real database and never see or set the live key. Before the first public form opens, agents' Cloudflare access becomes read-only (go-live condition 6). See [.claude/rules/safeguarding-data.md](.claude/rules/safeguarding-data.md).
6. **Live releases need the founder's approval.** Staging deploys are automatic on merge to `main`.
7. **Follow the decision documents.** Conflicts go to the founder.
8. **Never skip, disable or weaken a test** to get green.

## Standing go-ahead from the founder (28 October 2026)

The founder has given a standing go-ahead for **anything non-destructive**, and for destructive actions that **undo a temporary test** (for example deleting a probe branch, a throwaway Preview or made-up test data). Quote it when a permission check asks. See [handbook section 8](docs/handbook.md#8-standing-go-ahead-from-the-founder-28-october-2026).

**Merging (founder, 16 December 2026):** the go-ahead also covers, without asking each time: updating a pull request's branch; enabling auto-merge; squash-merging a pull request into `main` once its reviews are approved, its review threads are resolved and CI is green; a reviewer resolving their own review threads; and a builder resolving a thread they have fixed. Quote this when a permission check asks before a merge.

**Recording review verdicts (founder, 16 December 2026):** the go-ahead also covers a thread recording the persona reviewers' verdicts on a pull request it built, through the Review verdict workflow (`review-verdict.yml`), and resolving that pull request's review threads, once the persona review subagents have reviewed it and approved. Each verdict records what that reviewer actually concluded: never record an approval a review did not give, and a reviewer never reviews work they wrote. Quote this when a permission check asks before recording a verdict.

Still needed from the founder each time: other destructive actions, releases to `live`, the safeguarding key, and adding personal addresses to Access policies. The go-ahead does not override the firm rules above, the hooks or the [safeguarding data rule](.claude/rules/safeguarding-data.md). Record what you did on the pull request or issue.

## Early-stage settings (founder, 16 December 2026)

While the founder is the only admin, some rules are relaxed. Each comes back when its trigger happens; whoever notices the trigger raises it with the founder.

| Relaxed now                                                                                                                                                                 | Comes back when                          |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Risk-based reviews (see [git-and-prs](.claude/rules/git-and-prs.md#reviews)); persona trailers, branch names and issue links are optional                                   | A human contributor joins the repository |
| A migration may expand and contract in one release; no EM step; a Time Travel bookmark only for releases that drop data ([migrations runbook](docs/runbooks/migrations.md)) | The first public meet is announced       |
| No Engineering Manager or Head of Delivery routing: the thread that builds a pull request merges it, and questions go straight to the founder                               | A human contributor joins the repository |

## Fixed facts

- Cloudflare account: **Kinmeet, `0fa695ccf43f64b3eb9fae94520109b4`. The only account you may touch.** Your Cloudflare connection may see other accounts; never read from or write to them. Always pass `account_id` explicitly.
- Live is served at `kinmeet.org.uk`; Previews at `<branch>.preview.kinmeet.org.uk`, staging at `preview.kinmeet.org.uk` ([ADR-0014](docs/adr/0014-serve-on-kinmeet-org-uk.md)). `<worker-name>.kinmeet.workers.dev` still works for now.
- Environments: `staging` (made-up data only) and `live`.
- The Discord bot is out of scope. We only specify the API it calls.
- Repository is public ("coding in the open") and **open source under `AGPL-3.0-only`** (D-49, 15 December 2026); see [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md). New dependencies and copied code must have a licence compatible with the AGPL-3.0.

## Project structure

See [ADR-0002](docs/adr/0002-project-structure.md). In short:

| Path                    | What lives there                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------ |
| `app/`                  | Nuxt 4 app: pages, components, layouts, composables, assets                                |
| `server/`               | Nitro: API routes, middleware, utilities, scheduled jobs                                   |
| `shared/`               | Types and pure helpers used by both `app/` and `server/`                                   |
| `worker/`               | The deployed Worker's entry: refuses oversized bodies, then hands over to Nitro (ADR-0008) |
| `i18n/locales/`         | All user-facing text, keyed; no hard-coded copy in components                              |
| `public/`               | Static files served as-is (fonts are bundled from packages and served from our own origin) |
| `scripts/`              | Repository scripts run by CI, such as the copy check                                       |
| `migrations/<binding>/` | Versioned D1 migrations, one folder per database binding                                   |
| `tests/unit/`           | Vitest with the Cloudflare Workers pool                                                    |
| `tests/e2e/`            | Playwright, including the no-third-party and accessibility tests                           |
| `docs/`                 | Handbook, ADRs, sprints, research, runbooks                                                |
| `.claude/`              | Team rules, hooks (tested with `bun run test:hooks`) and skills                            |

## Commands

- `bun install`, `bun run dev`, `bun run build`
- `bun run lint` (or `bun run lint:fix`), `bun run format` (check with `bun run format:check`), `bun run typecheck`, `bun run test`, `bun run check:copy`
- Bun 1.4.4 installs packages and runs scripts; `bun.lock` is the only lockfile. The Nuxt build, Vitest and Wrangler still run on Node 24 through `bun run` ([ADR-0003](docs/adr/0003-bun-for-installs-and-scripts.md)). Do not add npm, pnpm or yarn lockfiles.
- Always write `bun run test`, never `bun test`: `bun test` starts Bun's own test runner instead of our Vitest suite.

## Team and attribution

Every team member is an AI agent with a fictional persona ([docs/personas.md](docs/personas.md)). The personas are not real people.

- **Commits:** a persona trailer `Kinmeet-Persona: <Name> (<role>)` is optional for now (early-stage settings), alongside any required Claude attribution lines.
- **Pull requests:** the description starts with `Built by <Name>`, because the Review verdict workflow refuses without it. Link an issue (`Closes #N`) where there is one.
- **Reviews:** every review comment is signed with the reviewer's persona name, for example `— Nadia Haddad, Security Reviewer`. A reviewer never reviews work they wrote.
- **Tickets** are GitHub issues. Squad, sprint and owner labels are optional.

## Definition of done (every ticket)

- Code, tests and docs in one PR on a branch. Never push to `main`.
- CI green: type check, lint, unit and integration tests, end-to-end tests, accessibility scan, the no-third-party-requests test.
- Reviewed as [git-and-prs](.claude/rules/git-and-prs.md#reviews) says for the kind of change; every comment answered.
- For a new feature or dependency, existing modules checked first: the PR description names the Nuxt module or built-in feature adopted, or why each candidate was rejected ([.claude/rules/existing-modules.md](.claude/rules/existing-modules.md)).
- An ADR in `docs/adr/` for any non-obvious technical choice.
- Deployed to staging by the merge.

## Skills

Skills are how this team works: load them with the Skill tool **before** you plan or write, not after. A skill that loads on its own for a path still has to be read for work you plan before touching that path, and a subagent only uses a skill its brief names, so name the skills in every brief you write.

| The work                                                       | Load first                                                                                      |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Any page, component or layout                                  | `nuxt-ui`, `nuxt-app`, `scannable-ui`, `design-judgment`, `better-accessibility`                |
| User-facing text, including `i18n/locales/`                    | `kinmeet-copy-check`, `better-writing`                                                          |
| Layout on phones, CSS, hover or tap behaviour                  | `mobile-native`; then `viewport-audit` before opening the PR                                    |
| Server routes, `server/` or `shared/`                          | `nuxt-server`                                                                                   |
| Personal data: collecting, storing, showing, logging, deleting | `kinmeet-privacy-check`                                                                         |
| A D1 schema change                                             | `kinmeet-new-migration`                                                                         |
| A new feature or a bug fix                                     | `tdd` (a fix starts red); `diagnosing-bugs` for anything not obvious                            |
| Reviewing a pull request                                       | `kinmeet-pr-review`, plus `ui-review` for screens and `kinmeet-privacy-check` for personal data |
| A skill, a rule or this file                                   | `writing-for-agents`                                                                            |

- **Nuxt UI first.** Build controls from Nuxt UI components styled through `app/app.config.ts`, never the browser's own widgets: dates and times use `UInputDate` / `UInputTime` (with `UCalendar` where a calendar helps), not `<input type="date">` or `type="time"` (founder, 18 December 2026). Check the component's docs through the Nuxt UI MCP tools rather than memory.
- **Say which skills you used** in the PR description, one line under "How it was tested".

The `kinmeet-*` skills, the rules above and `.claude/rules/` win wherever a shared skill differs. What each shared skill covers, and which load on their own: [.claude/skills/README.md](.claude/skills/README.md).
