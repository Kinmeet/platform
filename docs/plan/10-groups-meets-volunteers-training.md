# 10 Groups, meets, volunteers and training

[Back to the index](00-index.md)

_Update, 15 December 2026: anyone with frequent or sensitive access (organisers, deputies, group safeguarding contacts, regular helpers) has a managed `name@` account. Occasional helpers sign in with the email they gave on their application, with the narrow `helper` role ([05.4](05-identity-and-access.md#54-roles-and-permissions)). "Sinks" below are now outcome actions, and "rounds" are placements ([07](07-forms-engine.md))._

Tables are in [04](04-data-model.md#49-groups-meets-attendance-and-incidents-db). This section covers flows and screens.

## 10.1 Group lifecycle (M2a)

```mermaid
stateDiagram-v2
  [*] --> proposed: "start a group" form (signed-in or public, sink group_proposal)
  proposed --> approved: trustees approve (reserved matter, F4), recorded as a board decision
  proposed --> [*]: declined, submission retention applies
  approved --> paused: no organiser, or safeguarding lead pauses
  paused --> approved: board
  approved --> closed: board
  closed --> [*]
```

- A group needs an organiser and a group safeguarding contact (SG3) before it can publish meets.
- Group page: name, area, what to expect, how to come along, upcoming meets. Edited by the organiser; changes publish after D-24's rule (recommended: first version approved by the central team, later edits publish directly and are audited).
- The bot is told `group.approved` so it can create the Discord channel (if the founder's bot supports it).

## 10.2 Meets (M2a build; public in M3)

```mermaid
flowchart LR
  D[Draft by organiser] --> C{Checks}
  C -->|public place, within F1 scope, group has contact, organiser trained| P[Published]
  C -->|fails| D
  P --> U[Updated: bot told meet.updated]
  P --> X[Cancelled: bot told meet.cancelled]
  P --> F[Finished after ends_at]
```

Checks in code (fail closed): group is `approved`; the organiser and safeguarding contact are `active` with training current; `kind` is in the allowed list; no overnight meets (`ends_at` same day); a meet-specific risk checklist from area 3 confirmed (stored as a submission of the "meet checklist" form). While `public_meets_enabled` is off, published meets show only in the portal and to the bot on staging.

Location detail on public pages is D-27 (recommended: area and venue name publicly, exact meeting point in the Discord announcement and portal only).

## 10.3 Attendance and consent (M2b)

Needs P3 rows for attendance, consent and incidents first (D-28).

- At the meet, the organiser or contact records attendance on a phone: call name, age band (`under_16`, `16_17`, `18_plus`), parent or carer present for under-16s, and the consent check for 16 and 17 year olds.
- Consent for 16 and 17 year olds (SG1) is a public form sent by link to the parent or carer (sink `consent`); contact details are sealed (standard tier). Valid while attending, reviewed yearly.
- Rule checks: under-16s cannot be marked present without an adult present; 16 and 17 year olds without valid consent show a warning and a "send consent link" action.
- Attendance rows delete after 30 days unless linked to an incident (P3 draft).

## 10.4 Incidents (M2b)

- Incident form (sink `incident`): kind, what happened (sealed), first aid given, whether a child was involved. Not for safeguarding concerns: the form has a prominent "this is about someone's safety or wellbeing" button that opens the concern route instead.
- Readers: the group's organiser and contact, central team, safeguarding lead. Serious incidents raise a task for the chair (SG-02 reporting).

## 10.5 Volunteer pipeline (M2b)

Implements SG4 safer recruitment.

```mermaid
flowchart LR
  A[Application form, sink volunteer] --> R[Two references requested by email link]
  R --> I[Interview, notes sealed]
  I --> SD[Self-declaration: waits for area 5 appropriate policy document]
  SD --> DBS[DBS: seen, date, outcome only]
  DBS --> CC[Code of conduct confirmed]
  CC --> T[Training complete]
  T --> RD[Ready]
  RD -->|board approves organiser roles F4| ACT[Active, invitation sent]
```

- Each stage is a status on `volunteer_records` with who did it and when; the screen shows what is missing.
- References are requested with a single-use link to a short reference form; referee details are sealed.
- DBS: the lead or deputy records "seen on date, outcome"; the outcome is sealed and only they can see it; a renewal reminder goes out 2 months before `renew_by`. No certificate copy is ever stored (SG4).
- Self-declaration is criminal-record data; it is not built until area 5 adopts the appropriate policy document (Area 5 open item 3).

## 10.6 Training (M2b)

Implements SG5 and S8.

- Courses and modules are versioned content (`courses`, `course_versions`) with blocks (text, image, video file from R2, check-your-understanding questions) and an end test with a pass mark.
- Required courses per role: induction (everyone), safeguarding module with test (everyone), online-safety module (contacts and moderators). External courses (lead's designated course, first aid) are recorded as "certificate seen, date, expiry".
- Readiness for first meet = all required courses passed and current. Reminders 1 month before expiry.
- Training gaps shown to the board as yes or no per role only (D-22, recommended).

## 10.7 Organiser portal (M2a, M2b)

`/portal` for signed-in group roles: my group, meets, attendance, incidents, training, expenses (M3), concern form (M2c). Mobile first; works offline for attendance capture only if D-28 chooses it (recommended: no offline, keep it simple; a paper fallback sheet that is typed in later).
