---
name: domain-modeling
description: Build and sharpen a project's domain model. Use when discussing codebase terminology, editing the shared glossary, or recording or editing a decision.
---

# Domain Modelling

Actively build and sharpen the project's domain model as you design. This is the _active_ discipline: challenging terms, inventing edge-case scenarios, and writing the glossary and decisions down the moment they crystallise. (Merely _reading_ `GLOSSARY.md` for vocabulary is not this skill: that's a one-line habit any skill can do. This skill is for when you're changing the model, not just consuming it.)

## File structure

This repository's homes for both:

- **Glossary**: `docs/glossary.md`, created lazily in the format below. `.claude/rules/terminology-and-copy.md` already fixes the public words ("all-ages", "local group", "meet"), so the glossary never contradicts it.
- **Decisions**: `docs/adr/`, numbered, using `docs/adr/template.md` (it wins over `ADR-FORMAT.md` where they differ). The F, SG, S and P decision documents are already made: never reopen them in an ADR; a conflict goes to the Head of Delivery as a question.

Wherever this skill or its format files say `GLOSSARY.md`, read `docs/glossary.md`; wherever they say ADR, read `docs/adr/`. Keep the format files' rules (tight definitions, an _Avoid_ list, the three-part bar for recording a decision) but follow `docs/adr/template.md` and the existing numbering, and never delete a recorded decision; a new ADR supersedes it and says so. A non-obvious technical choice gets its ADR in the same pull request (`CLAUDE.md`).

## During the session

### Challenge against the glossary

When the user uses a term that conflicts with the existing language in `GLOSSARY.md`, call it out immediately. "Your glossary defines 'cancellation' as X, but you seem to mean Y. Which is it?"

### Sharpen fuzzy language

When the user uses vague or overloaded terms, propose a precise canonical term. "You're saying 'account': do you mean the Customer or the User? Those are different things."

### Discuss concrete scenarios

When domain relationships are being discussed, stress-test them with specific scenarios. Invent scenarios that probe edge cases and force the user to be precise about the boundaries between concepts.

### Cross-reference with code

When the user states how something works, check whether the code agrees. If you find a contradiction, surface it: "Your code cancels entire Orders, but you just said partial cancellation is possible. Which is right?"

### Update GLOSSARY.md inline

When a term is resolved, update `GLOSSARY.md` right there. Don't batch these up: capture them as they happen. Use the format in [GLOSSARY-FORMAT.md](./GLOSSARY-FORMAT.md).

`GLOSSARY.md` should be totally devoid of implementation details. Do not treat `GLOSSARY.md` as a spec, a scratch pad, or a repository for implementation decisions. It is a glossary and nothing else.

### Offer ADRs sparingly

Only offer to create an ADR when all three are true:

1. **Hard to reverse**: the cost of changing your mind later is meaningful
2. **Surprising without context**: a future reader will wonder "why did they do it this way?"
3. **The result of a real trade-off**: there were genuine alternatives and you picked one for specific reasons

If any of the three is missing, skip the ADR. Use the format in [ADR-FORMAT.md](./ADR-FORMAT.md).
