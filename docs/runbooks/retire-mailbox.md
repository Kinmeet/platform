# Retire or reuse a Kinmeet mailbox

- **Who may do this:** someone with a role that may close accounts (`people.close`), and the Kinmeet mail admin. Closing asks for a fresh passkey.
- **Access needed:** the People pages in the admin, and the Kinmeet mail admin
- **Time needed:** 5 minutes
- **Last tested:** not yet

## When to use this

Before a person's own mailbox in Kinmeet mail (for example `sample.person@`) is deleted, renamed or given to someone else.

While Kinmeet mail is the bridge, the first fresh two-step mail sign-in from a mailbox can link to the managed account whose sign-in address is that mailbox, if the account has no link and no passkey yet (ADR-0016, "Link to mail"). So whoever holds the mailbox can take over an account that was never linked, with its roles. Closing the account first stops that.

## Before you start

Check that the mailbox is a person's own login mailbox, not a shared role mailbox. Role mailboxes don't sign in.

## Steps

1. In the admin, open **People** and find the person by their community name.
2. Close their account. This ends all their roles at the same time. If they are the safeguarding lead or deputy, directly or through a team, closing them needs two people: follow the two-person route on the People page, and wait until the close is done.
3. Only then delete, rename or reassign the mailbox in Kinmeet mail.
4. If the mailbox goes to someone new, add a new account for them on the People page. Don't reopen the old one.

## Check it worked

The person's account shows as closed on the People page before the mailbox changes hands.

## If something goes wrong / how to undo

If a mailbox was reassigned before the account was closed, close the account straight away, and check the audit log for a `link_mail_account` entry on it. If one was written after the mailbox changed hands, tell the founder straight away: it may be a personal-data breach to assess, because the new holder could use the account's roles and read what those roles can read.
