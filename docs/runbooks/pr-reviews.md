# Record a review verdict as the reviewer bot

- **Who may do this:** a reviewer persona (Tech Lead, Security, Privacy and Safeguarding, Accessibility, Test) who has finished a review. Never the builder of the pull request.
- **Access needed:** permission to run workflows on Kinmeet/platform. The bot's token is the Actions secret `REVIEWER_TOKEN`; nobody handles its value.
- **Time needed:** a minute.
- **Last tested:** not yet (needs the secret; see "Before you start").

## When to use this

Review agents reach GitHub through the founder's account. GitHub never lets a pull request's author approve it or request changes, and every pull request is opened under that account. So:

1. The reviewer posts the findings as a normal review with the event `COMMENT`, with inline comments, signed with their persona name (`kinmeet-pr-review`).
2. The reviewer then runs the **Review verdict** workflow, which records the verdict as the reviewer bot: `APPROVE` once there is nothing left to fix, `REQUEST_CHANGES` while a must-fix is open.

The `reviewer` input is a fixed list of the five reviewer personas, written exactly as below. The workflow refuses if the pull request's "Built by" line names the same persona, or if the description has no "Built by" line. Pull requests opened by Dependabot (`dependabot[bot]`) skip this check: no persona built them, so any reviewer persona may record their verdict.

- Nadia Haddad, Security Reviewer
- Ezra Quinn, Privacy and Safeguarding Reviewer
- Robin Achterberg, Accessibility Reviewer
- Kit Morgan, Test Engineer
- Theo Marsh, Tech Lead

## Before you start

The founder, once only:

1. Creates the bot account and gives it the **Write** role on this repository.
2. Adds its fine-grained token (this repository only; Pull requests read and write, Contents read) as the repository's Actions secret `REVIEWER_TOKEN`. In GitHub: Settings → Secrets and variables → Actions → New repository secret.
3. Renews the token before it expires and updates the secret.

## Steps

Before you post anything, read every finding and verdict body for names. Never write the founder's name, or say that any name or example belongs to the founder or another real person. A verdict body cannot be edited from an agent session once the bot has posted it, and an edited comment keeps its old text in the edit history.

```sh
gh api -X POST repos/Kinmeet/platform/actions/workflows/review-verdict.yml/dispatches \
  -f ref=main \
  -f 'inputs[pr]=183' \
  -f 'inputs[verdict]=APPROVE' \
  -f 'inputs[reviewer]=Theo Marsh, Tech Lead' \
  -f 'inputs[body]=Approve. All review threads are answered and CI is green.'
```

The workflow reviews the pull request's current head commit. Run it only after checking that head is the commit you reviewed.

## Check it worked

The pull request shows a review from the bot account with your verdict, your signature and the commit it applies to. The workflow's run log prints the review's link.

## If something goes wrong / how to undo

- "The REVIEWER_TOKEN secret is not set": ask the founder to add it (above).
- A verdict posted in error: run the workflow again with the right verdict. A later review from the same account replaces the earlier one in the pull request's review status.
- "… built pull request #N, so they can't record its review verdict": a reviewer never reviews work they built. Ask another reviewer persona.
- "… has no "Built by" line": the builder adds the line to the description (see the pull request template), then you run the workflow again. Dependabot's pull requests never hit this: the workflow skips the check for `dependabot[bot]`.

## What this does not prove

Every agent works through the founder's account, so anyone who can run workflows can run this one under any reviewer persona. A verdict is a record of a review, not proof of who reviewed. The real controls are:

- **The founder's merge of `main` into `live`.** Nothing reaches live without it, whatever the approvals on `main` say.
- **A founder-only ruleset bypass**, if the founder ever turns on "Require review from Code Owners" for `main`.

Code owners are not a required review. `.github/CODEOWNERS` names the founder on the paths that decide what reaches live or what agents may do: the `wrangler*.jsonc` files, `package.json`, `.github/`, `.claude/hooks/`, `.claude/settings.json`, `scripts/d1-migrate.sh`, `scripts/check-*`, `shared/deploy-env.ts`, `server/safeguarding/` and `migrations/`. GitHub shows the founder as their owner, so a change to them is flagged for the founder's attention. But every pull request is opened under the founder's account, and GitHub doesn't count an author's own review toward a required code-owner review. So with that setting on, these paths could merge only through the founder's bypass, and with it off, code owners enforce nothing. Agents never change the ruleset.
