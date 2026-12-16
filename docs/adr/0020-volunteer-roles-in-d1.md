# ADR-0020: Volunteer roles kept in D1 and managed in the admin

- **Status:** Proposed
- **Date:** 16 December 2026
- **Author:** Ade Bankole (Backend Engineer)
- **Reviewers:** Theo Marsh (Tech Lead), Nadia Haddad (Security Reviewer), Ezra Quinn (Privacy and Safeguarding Reviewer), Robin Achterberg (Accessibility Reviewer), Kit Morgan (Test Engineer)
- **Related:** issue #19 (role config), Q3, ADR-0011 (stored forms and stored admin text), ADR-0019 (audit actions as rows), P4

## Context

The roles we recruit for (trustee, treasurer, the artists and the rest) were a file each in `shared/forms/roles/`, with their words in `i18n/locales/en-GB.json` under `roles`. Adding a role, changing a sentence or opening applications needed a pull request and a live release. The founder asked for roles to be managed fully from the admin, and chose on 16 December 2026 that this covers volunteer roles only: the P4 roles that decide what a signed-in person may do stay reviewed code (`shared/privacy/roles.ts`, `shared/auth/permissions.ts`), because they guard safeguarding, money and people's data.

A role's application form is already a stored form (ADR-0011) with the role's slug, built in the forms builder, so only the role's listing and page were still in code.

## Decision

Volunteer roles live in a `volunteer_roles` table (migration 0029), one row per role, with a slug, a status, a position and the role's words per locale as JSON. The admin's new **Volunteer roles** area adds roles, edits their words, orders them, and moves them between three statuses:

- `draft`: in the admin only;
- `listed`: a card on the home page and `/roles`, with no page;
- `open`: a card, a page at `/roles/<slug>` and its application at `/roles/<slug>/apply`.

The public pages read `/api/roles` (listed and open cards) and `/api/roles/<slug>` (an open role's page). Drafts never leave the admin.

Rules the code keeps:

- **Stored admin text (ADR-0011).** The words are kept per locale with an en-GB fallback, shown only as text, and checked on every save for banned terms, US spellings and words that ask for passwords, codes or bank details, so nothing that fails is stored. That last check lets one phrase through, "bank account", because the trustee's description needs it, but not when a word such as "number" or "details" follows it, so "bank account number" is still refused (Ezra, #383). A paid tag must say it is paid in its words, as its colour can't be the only sign (WCAG 1.4.1).
- **Enough for its status.** A listed role needs a summary. An open role needs its apply button, sections, "at a glance" rows and next steps, and a stored form with its slug that has a published version collecting for an application purpose from P3 (`trustee_application` for the trustee, `volunteer_application` for any other role, added 16 December 2026). The application page's "Where this goes" note follows that purpose, not the role's address, and says "trustee record" or "volunteer record" to match. A save that would leave an open role without its page is refused.
- **Two permissions.** `volunteer_roles.edit` adds roles and changes drafts. `volunteer_roles.publish` is needed, with a fresh passkey, for anything the public site shows: saving a listed or open role, changing a status, and moving a role when either of the two swapped shows on the site. Both go to the secretary, who already publishes forms. This is a P4 change.
- **Audited.** Every change writes an audit entry in the same batch, only if the change happened (new actions in `audit_actions`, ADR-0019). A save names the revision it started from, and a status change bumps the revision, so two people never overwrite each other. The store writes against the row the route checked (its revision and status), never a second read, so a role that left draft after the permission check is refused as changed (Nadia, #383). A move records an entry for both roles.
- **Slugs and forms.** A role's slug is fixed when it is made, and a role can't take a slug a form already has. Forms may now take a role's slug, which makes that form the role's application; `/f/<slug>` moves to `/roles/<slug>/apply` while the role is open, and the form is answered nowhere while the role is not. A draft role with a form can't be deleted, because deleting it would let the form answer at `/f/<slug>` without the publishing permission. Forms have no delete, so such a role stays as a draft, which keeps it and its form off the site. The delete repeats the form check in the same statement, so a form made in between still stops it. Role addresses are lower case, and a mixed-case one is a 404, so a page and its form-page CSP always agree.
- **Routes by pattern.** Which roles are open is no longer known when the app is built, so role pages and applications are matched by pattern (`ROLE_PAGE`, `ROLE_APPLY_PAGE` in `shared/routes.ts`), as stored forms at `/f/<slug>` already are. The trustee stands for them in the route list the no-third-party, accessibility and header tests load.

The migration seeds the six roles as they were in code, with the founder's copy edits from #363. The trustee stays open; the rest stay drafts.

## Options considered

| Option                                              | For                                                                        | Against                                                                                                                       |
| --------------------------------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| A table of roles with JSON words (chosen)           | One row per role; the words travel with their role; easy to validate whole | JSON isn't queryable by field, which nothing needs                                                                            |
| Roles as stored forms with extra fields             | One builder for everything                                                 | Mixes what a role says with what its form asks; the form's purpose, readers and second approval rules don't fit a description |
| Keep roles in code, with an admin that opens a PR   | Every change reviewed                                                      | Still needs a release for each change, which is what the founder asked to end                                                 |
| Also make P4 permission roles editable in the admin | One place for "roles"                                                      | Reopens P4 and the safeguarding rules; the founder chose not to                                                               |

## Consequences

- New roles, wording changes and opening applications need no release. The secretary does them, with a fresh passkey for anything the site shows.
- Role words are no longer in `i18n/locales/`, so `check:copy` no longer sees them; the same checks run on save instead, and a test checks the seeded roles pass them.
- The public role pages make one database read each. They are small and not cached (`no-store`), as the stored forms' API is.
- Translating a role means adding a locale to its JSON when the site offers a second language; the schema accepts en-GB only until then.
- The table holds no personal data. Who changed a role is in the audit log.

## Sources

None beyond the repository's own decisions; no new dependency or platform feature is used.
