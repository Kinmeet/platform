# Retire or reuse a Kinmeet mailbox

- **Who may do this:** someone with a role that may close accounts (`people.close`), and the Kinmeet mail admin. Closing asks for a fresh passkey.
- **Access needed:** the People pages in the admin, and the Kinmeet mail admin
- **Time needed:** 5 minutes
- **Last tested:** not yet

## When to use this

Before a person's own mailbox in Kinmeet mail (for example `sample.person@`) is deleted, renamed or given to someone else.

While Kinmeet mail is the bridge, **every** new mail sign-in to the admin keeps a People record in step (ADR-0016, "Link to mail"). It links the managed account whose sign-in address is that mailbox, if the account has no link and no passkey yet, or makes a new managed account for the address if nobody has it. While that person has no passkey, it also grants them the mail roles the platform copies (`central_team` and `developer` today). So whoever holds the mailbox can take over an account that was never linked, with its roles, and once the old account's row is gone (30 days after closing) their first sign-in makes a fresh account with whatever roles Kinmeet mail still gives the mailbox. Closing the account first, and ending the mailbox's roles in Kinmeet mail, stops that. A closed or suspended account is never reopened by a mail sign-in.

## Before you start

Check that the mailbox is a person's own login mailbox, not a shared role mailbox. Role mailboxes don't sign in.

## Steps

1. In the admin, open **People** and find the person by their community name.
2. Close their account. This ends all their roles at the same time. If they are the safeguarding lead or deputy, directly or through a team, closing them needs two people: follow the two-person route on the People page, and wait until the close is done.
3. In the Kinmeet mail admin, remove the mailbox's roles in the platform app (**Apps**), so a later sign-in from it is refused.
4. Only then delete, rename or reassign the mailbox in Kinmeet mail.
5. If the mailbox goes to someone new, give it the roles they should have in Kinmeet mail. Their account is made on their first sign-in, once the old account's row has been deleted (30 days after it was closed); until then the address is taken and no account is made, though they can still sign in. Or add them yourself on the People page. Don't reopen the old one.

## Check it worked

The person's account shows as closed on the People page before the mailbox changes hands.

## If something goes wrong / how to undo

If a mailbox was reassigned before the account was closed, close the account straight away, and check the audit log for entries by a `mail:` actor after the mailbox changed hands: `link_mail_account` or `invite_person` on a `people` row, or `grant_role`. If one was written after the mailbox changed hands, tell the founder straight away: it may be a personal-data breach to assess, because the new holder could use the account's roles and read what those roles can read.
