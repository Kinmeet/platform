# Git and pull requests

- **Never push to `main`.** Work on a branch and open a PR. A name like `<squad>/<issue-number>-<slug>` is welcome but optional for now (early-stage settings in `CLAUDE.md`).
- **One change, one PR**, containing code, tests and docs together. Keep PRs small enough to review in one sitting.
- **Commit messages:** British English, imperative summary line under 72 characters, a body explaining why. A `Kinmeet-Persona: <Name> (<role>)` trailer is optional for now. Add any required Claude attribution lines.
- **PR description:** starts with `Built by <Name>` (the Review verdict workflow needs it), then `Closes #N` where there is an issue, what changed and why, how it was tested, and the reviewers by persona name. No personal data, secrets, internal hostnames or tokens. If the session tooling adds a "Requested by" line, it says "the founder", or leave the line out.

## Reviews

Risk-based (the founder, 16 December 2026). A reviewer never reviews their own work and signs every comment with their persona name.

| The change touches                                                         | Reviews                                                         |
| -------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Docs, comments, copy only, or a dependency bump with no code change        | None needed. The builder may merge once CI is green             |
| Anything else                                                              | The Tech Lead, last                                             |
| Sign-in, sessions, roles, permissions, headers, crypto, uploads or secrets | Also the Security Reviewer                                      |
| Personal data, `purposes.ts`, retention, or safeguarding code              | Also the Privacy and Safeguarding Reviewer (always, a red line) |
| Pages or components people see                                             | Also the Accessibility Reviewer                                 |

There is no separate Test Engineer review: each reviewer checks the tests for their area.

- **Nits** go in the review body, not as inline threads, so they never hold up a merge.
- **Answer every review comment**, with a fix or a reason. The builder may resolve a thread once they have fixed exactly what it asked; the reviewer re-checks it in the next pass and reopens it if not.

## Merging

- **Merge** when CI is green, the reviews above are approved and the review threads are resolved. The thread that built the PR merges it (squash), under the founder's standing go-ahead in `CLAUDE.md`. Releases to `live` stay the founder's.
- **Verdicts:** once the persona review subagents have reviewed and approved, the thread that built the PR records their verdicts with the Review verdict workflow and resolves the review threads, under the same standing go-ahead. A verdict only ever records what that review concluded.
- **`main` does not need to be up to date** before a merge, but both required checks (unit and end-to-end) must pass. If a PR conflicts with `main`, bring `main` in with a merge, not a rebase and force-push, so the approved commits stay the same.
- **Labels:** updating an issue's labels through the GitHub tools replaces the whole set. Read the current labels first and send them all back with the new one.
- **Never** use `--no-verify`, force-push someone else's branch, rewrite `main` history, or commit generated build output.
- **ADRs:** a non-obvious technical choice gets an ADR in `docs/adr/` in the same PR.
