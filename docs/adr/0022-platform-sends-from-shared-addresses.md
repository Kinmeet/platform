# ADR-0022: The platform sends mail from shared addresses, starting with hello@

- **Status:** Proposed
- **Date:** 16 December 2026
- **Author:** Mei Lin Tan (Frontend Engineer)
- **Reviewers:** Nadia Haddad, Ezra Quinn, Robin Achterberg, Theo Marsh
- **Related:** issue #396, plan 08 (mail platform, chunk 3), ADR-0006, ADR-0011, ADR-0015, ADR-0016, P3

## Context

Say hello messages come in through a form on the website, and the central team answers them from the hello mailbox in Kinmeet mail, then marks each one replied on the admin page. The founder decided on 16 December 2026 that:

- the platform sends the reply itself, from hello@, set up ready for all of Kinmeet mail to move into the platform (plan 08);
- the platform keeps the text of what we wrote, so the whole conversation, and later the replies that come back, is in one place.

The platform already sends one kind of email: the fixed sign-in link from no-reply@, through a Cloudflare Email Service `send_email` binding on live and a capture transport everywhere else (ADR-0006, ADR-0016). A reply is different, because a person writes the text, and it goes to an address a member of the public gave us.

## Decision

Send replies through a small, general sending module, `server/mail/outbound.ts`, with one shared address today:

- **One binding for shared addresses.** Live has a second `send_email` binding, `MAIL`, whose allowed senders are exactly the shared addresses the platform sends from (today `hello@kinmeet.org.uk`, named in the `HELLO_EMAIL_FROM` variable). Another address is added to `MAILBOXES`, to the binding's allowed senders and to its own variable; no other code changes. no-reply@ keeps its own binding, so a mistake in one can't send as the other.
- **Live sends; nowhere else does.** As for sign-in links, local runs, tests, Previews and staging use the capture transport, which keeps nothing and logs a code. A missing or misspelt `KINMEET_ENV`, a missing binding or a wrong address fails closed (503). The page tells someone on a test site that nothing was emailed.
- **Plain text, no tracking.** Our text as written, then a fixed footer from `i18n/locales/` saying why they got it and that they can reply. From "Kinmeet" at hello@, with replies going back to hello@. No HTML, links we add, images or open tracking. Custom headers aren't used: Email Service sets the Message-ID itself.
- **The text is kept, sealed.** `mail_messages` (migration 0033) holds each message: the mailbox, direction (`out` now, `in` for chunk 4), the response it is about, the sender's opaque id, Cloudflare's id for the send, the time, when it was confirmed (`sent_at`: a reply is claimed before it is sent, and only confirmed replies are shown, kept or handed over), and the text sealed in the standard tier at `mail_messages:<id>:body` (ADR-0015). The daily job re-seals it during a key rotation.
- **Kept as long as the message it answers.** A say hello message is kept 12 months from the last reply (P3). Each reply's `delete_after` is the response's, and recording any reply (sent here or marked by hand) moves every message about that response on with it. They are deleted with the response, by hand, by a safeguarding hand-over or by the daily job, and the job also deletes any message past its own date.
- **Order: seal and claim, send, then confirm.** The text is sealed and claimed as a row with no `sent_at` and a deletion date 15 minutes away, in one statement that also checks the hourly limit (30 replies a person). Then it is sent. Only after a send succeeds is the row confirmed, in the same batch that marks the response replied, raises the replied count, moves the dates on and writes the `send_reply` and `mark_replied` audit entries. A failed send deletes the claim and says so (502); a claim whose request never finishes is never shown and goes at the next daily run.
- **Same rights as marking a reply.** `POST /api/admin/f/:id/responses/:rid/reply` needs `submissions.move`, a reader role on the form, no declared conflict of interest, and a say hello form. The address is opened only to send and never returned to the page.

## Options considered

| Option                                                      | For                                                                                                                   | Against                                                                                                                                                                  |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A general sending module and `mail_messages` table (chosen) | Ready for plan 08 chunks 3 and 4; one place for every conversation; dates and sealing like the rest of the forms data | A new table and binding to review now                                                                                                                                    |
| Keep replying in Kinmeet mail, mark by hand                 | Nothing new                                                                                                           | The founder wants it in one place; replies stay split from the message                                                                                                   |
| Store the reply as a move's reason on the response          | No new table                                                                                                          | Moves hold short reasons, not mail; nothing for incoming replies                                                                                                         |
| Reuse the sign-in binding with hello@ added                 | One binding                                                                                                           | A bug in either could send as the other; mixes a fixed template with free text                                                                                           |
| Thread incoming replies by our Message-ID                   | Standard threading                                                                                                    | Email Service won't let us set Message-ID, and its returned id isn't documented as the header. Chunk 4 matches incoming mail by the sender's address blind index instead |

## Consequences

- **Founder step before live sending:** onboard `kinmeet.org.uk` for Email Sending with hello@ as a sender (the same step as for no-reply@). Live already has the `MAIL` binding and `HELLO_EMAIL_FROM`, so until then the page shows the reply box but each send fails with 502 and nothing is kept; "mark as replied" still works.
- Mail stays in Kinmeet mail as well for now: replies to hello@ arrive there until chunk 4 moves hello@'s routing to the platform. The team should read replies there in the meantime.
- A safeguarding hand-over takes our replies with the response (`handoverContent`), as it takes reviewers' comments (#196): the lead needs to know what the person was already told, and the general copy, replies included, is then deleted (the Privacy and Safeguarding Reviewer, #411).
- `mail_messages` is personal data with its own `delete_after`, listed in the retention schema test, and deleted by the daily job.
- Free text sent to a member of the public: there is no copy check on what the team writes, by design (it's a personal reply), but it is sent as plain text only and the address backstop refuses header injection.

## Sources

- Cloudflare Email Service, Workers API (`send()`, address objects, `replyTo`, `messageId`): https://developers.cloudflare.com/email-service/api/send-emails/workers-api/ , checked 16 December 2026.
- Cloudflare Email Service, headers reference (Message-ID is set by the platform; `In-Reply-To` and `References` allowed): https://developers.cloudflare.com/email-service/reference/headers/ , checked 16 December 2026.
