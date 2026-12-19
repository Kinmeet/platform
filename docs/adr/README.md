# Architecture decision records

An architecture decision record (ADR) explains one non-obvious technical choice: what we decided, why, and what it costs us. They let someone joining later, or a future maintainer (P7), understand the platform without asking.

## When to write one

Write an ADR in the same pull request as the change when you:

- choose between real alternatives (a library, a service, a storage pattern, a deploy route);
- add a new database, bucket, Worker or outside service;
- depart from a convention in `CLAUDE.md` or an earlier ADR;
- make a choice a reviewer asked you to justify.

Do not write one for choices already made in the F, SG, S and P documents. Link to them instead.

## How

1. Copy [template.md](template.md) to `NNNN-short-title.md`, using the next number.
2. Fill it in briefly. Most ADRs fit on one screen.
3. Set the status to **Proposed**. The Tech Lead marks it **Accepted** when the PR merges.
4. Never rewrite an accepted ADR's decision. To change course, write a new ADR and mark the old one **Superseded by ADR-NNNN**.

## Index

| Number                                               | Title                                                                            | Status                                                                                           |
| ---------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| [0001](0001-deploys-with-workers-builds.md)          | Deploys with Workers Builds and Worker Previews                                  | Accepted; hostnames updated by 0014, Access on admin paths replaced by 0012                      |
| [0002](0002-project-structure.md)                    | Project structure                                                                | Accepted                                                                                         |
| [0003](0003-bun-for-installs-and-scripts.md)         | Bun for installs and scripts                                                     | Accepted                                                                                         |
| [0004](0004-nonce-based-csp.md)                      | Nonce-based CSP for Nuxt's inline scripts                                        | Proposed                                                                                         |
| [0005](0005-form-validation-with-zod.md)             | Form validation with Zod                                                         | Accepted                                                                                         |
| [0006](0006-email-sending.md)                        | Fixed-template email with a capture sink until we have a domain                  | Accepted                                                                                         |
| [0007](0007-self-hosted-fonts.md)                    | Self-hosted fonts from Fontsource                                                | Accepted                                                                                         |
| [0008](0008-worker-entry-in-front-of-nitro.md)       | A Worker entry in front of Nitro for request body limits                         | Accepted                                                                                         |
| [0009](0009-adopt-nuxthub.md)                        | Adopt NuxtHub, keeping our Worker entry, environments and migrations             | Accepted                                                                                         |
| [0010](0010-generic-forms-and-mail.md)               | Forms built on the site, and a mail platform reimplemented from mailflare        | Superseded by [0011](0011-forms-engine-port.md) (forms); mail part overtaken by plan 08 and D-49 |
| [0011](0011-forms-engine-port.md)                    | A fuller forms engine and builder, under Kinmeet's purpose rules                 | Accepted                                                                                         |
| [0012](0012-sign-in-through-kinmeet-mail.md)         | Sign in through Kinmeet mail, not Cloudflare Access                              | Accepted (released to live in #189); superseded in stages by 0016                                |
| [0013](0013-adopt-nuxt-ui.md)                        | Adopt Nuxt UI, with every icon bundled at build time                             | Accepted (released to live in #189)                                                              |
| [0014](0014-serve-on-kinmeet-org-uk.md)              | Serve the platform on kinmeet.org.uk, with Previews under preview.kinmeet.org.uk | Accepted (released to live in #189)                                                              |
| [0015](0015-standard-tier-encryption.md)             | Standard-tier encryption at rest, with envelope keys in the Worker               | Proposed                                                                                         |
| [0016](0016-platform-identity-provider.md)           | The platform signs people in itself                                              | Proposed                                                                                         |
| [0017](0017-drizzle-schemas.md)                      | Where Drizzle schemas live, and how they stay true                               | Proposed                                                                                         |
| [0018](0018-public-forms-need-javascript.md)         | Public forms need JavaScript, with email as the alternative                      | Proposed                                                                                         |
| [0019](0019-audit-actions-as-rows.md)                | Audit actions as rows, checked by a trigger                                      | Proposed                                                                                         |
| [0020](0020-volunteer-roles-in-d1.md)                | Volunteer roles kept in D1 and managed in the admin                              | Proposed                                                                                         |
| [0021](0021-drag-and-drop-board.md)                  | Drag and drop on the responses board with dnd-kit                                | Proposed                                                                                         |
| [0022](0022-platform-sends-from-shared-addresses.md) | The platform sends mail from shared addresses, starting with hello@              | Proposed                                                                                         |
| [0023](0023-form-steps-in-browser-history.md)        | A form's steps in the browser's history, as `?step=n`                            | Proposed                                                                                         |
