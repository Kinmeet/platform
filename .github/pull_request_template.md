<!-- The first lines of the description are the attribution block, if one is required.
     Its "Requested by" line names a role, never a person: write "Requested by the founder" (firm rule 3).
     The PR description check fails on a name, and passes again once the description is edited. -->

Built by <!-- persona name and role -->

Closes #<!-- issue number, if there is one -->

## What this changes

<!-- Plain English: what and why. Link the decision (F, SG, S or P document, ADR) it follows. -->

## Existing modules checked

<!-- For a new feature or dependency only; delete otherwise. The Nuxt module, built-in feature or package adopted, or each candidate considered and why it was rejected, or "None found" and where you looked. See .claude/rules/existing-modules.md. -->

## How it was tested

<!-- Commands run and what they showed. -->

Skills used: <!-- the skills loaded for this change; see CLAUDE.md, Skills -->

## Checklist

- [ ] CI is green (type check, lint, unit, end-to-end, accessibility, no-third-party)
- [ ] Reviewers match the kind of change (`.claude/rules/git-and-prs.md`, Reviews)
- [ ] No personal data or secrets in code, tests, fixtures, logs or this description
- [ ] The "Requested by" line says "the founder", never a name
- [ ] No new third-party requests (Turnstile only on form pages)
- [ ] User-facing text is in the translation files, in British English, and uses Kinmeet terms
- [ ] Existing modules were checked before building (new features and dependencies)
- [ ] An ADR is added for any non-obvious technical choice
- [ ] Docs updated

## Reviewers

<!-- Persona names: tech lead, and security, privacy or accessibility where relevant. -->
