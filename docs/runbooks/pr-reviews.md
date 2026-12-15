# Record a review verdict as the reviewer bot

- **Who may do this:** a reviewer persona (Tech Lead, Security, Privacy and Safeguarding, Accessibility, Test) who has finished a review. Never the builder of the pull request.
- **Access needed:** permission to run workflows on Kinmeet/platform. The bot's token is the Actions secret `REVIEWER_TOKEN`; nobody handles its value.
- **Time needed:** a minute.
- **Last tested:** not yet (needs the secret; see "Before you start").

## When to use this

Review agents reach GitHub through the founder's account. GitHub never lets a pull request's author approve it or request changes, and every pull request is opened under that account. So:

1. The reviewer posts the findings as a normal review with the event `COMMENT`, with inline comments, signed with their persona name (`kinmeet-pr-review`).
2. The reviewer then runs the **Review verdict** workflow, which records the verdict as the reviewer bot: `APPROVE` once there is nothing left to fix, `REQUEST_CHANGES` while a must-fix is open.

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
- Anyone who can run workflows can run this one, so it records a reviewer's verdict but does not prove who reviewed. The founder's merge stays the control.
