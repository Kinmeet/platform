# 04 Data model

[Back to the index](00-index.md)

_Update, 15 December 2026: the forms tables are now `forms_forms`, `forms_versions`, `forms_responses`, `forms_answers` and `forms_moves` (migration 0010, ADR-0011), replacing 4.6. Sessions are as in migration 0009. People, passkeys and roles are in [05.3](05-identity-and-access.md#53-target-the-platforms-own-sign-in). Every column that holds personal data is stored in the standard tier: ciphertext plus master-key version and wrapped data key ([22](22-encryption-by-default.md)). `sealed_json` and level-2 fields below mean that. Safeguarding and vault tables are in the sealed tier. Metadata (`purpose`, `delete_after`, ids, times, status) stays in the clear, so the retention registry is unchanged._

## 4.1 Conventions

These hold for every table in every database.

- `STRICT` tables. Primary keys are random UUIDv4 text (`id TEXT PRIMARY KEY`), except where an HMAC id is required (safeguarding items).
- Times are `INTEGER` Unix-epoch seconds, UTC. Dates shown to people are formatted in `Europe/London`.
- Choices and lengths are enforced by `CHECK` constraints as a backstop to Zod.
- **Every personal-data row has `purpose TEXT NOT NULL` and `delete_after INTEGER NOT NULL`**, set when it is stored, with an index on `delete_after`. The retention job is generic over a registry of tables (section 4.12).
- Nothing about the connection is stored: no IP address, user agent, Turnstile token or raw MIME headers.
- People appear in operational tables by `person_id`; in the audit log by `actor_id` (a person id from M2a; the Access `sub` before that). Never by name or email.
- JSON columns are validated by a Zod schema on write and capped in size by a `CHECK (length(col) <= n)`.
- Append-only tables (`audit_log`, `form_versions`, `page_versions`, `template_versions`) have triggers that refuse `UPDATE`, and refuse `DELETE` before `delete_after`.
- Drizzle defines the schema for typed queries; migrations are SQL files reviewed by hand (`migrations/<binding>/NNNN_name.sql`). Safeguarding and vault tables are not in the shared Drizzle schema; their modules own their own typed access.

## 4.2 Databases

| Binding    | Holds                                                                                                                                                  | Milestone |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- |
| `DB`       | Everything except safeguarding records and the vault. Holds the interim `safeguarding_items` until the M2c sunset                                      | M0        |
| `SG_DB`    | Browser-encrypted concern reports, case records, key holders, wrapped keys, anonymised counts                                                          | M2c       |
| `VAULT_DB` | Browser-encrypted vault                                                                                                                                | M2c       |
| `KV`       | Short-lived tokens only: email sign-in links, Discord link codes, WebAuthn challenges, receipt-window markers, rate-limit helpers. Every key has a TTL | M0        |
| `R2`       | Files: mail attachments, expense receipts, training materials, page images. Random keys, never public                                                  | M1        |
| `BACKUPS`  | Encrypted backup bundles                                                                                                                               | M2c       |

## 4.3 Core entity relationships

```mermaid
erDiagram
  PEOPLE ||--o{ ROLE_ASSIGNMENTS : holds
  GROUPS ||--o{ ROLE_ASSIGNMENTS : scopes
  PEOPLE ||--o{ PASSKEYS : signs_in_with
  PEOPLE ||--o{ SESSIONS : has
  PEOPLE ||--o| DISCORD_LINKS : links
  FORMS ||--o{ FORM_VERSIONS : publishes
  FORMS ||--o| FORM_DRAFTS : edits
  FORMS ||--o{ ROUNDS : opens
  FORM_VERSIONS ||--o{ FORM_SUBMISSIONS : validates
  FORM_SUBMISSIONS ||--o{ SUBMISSION_EVENTS : records
  FORM_SUBMISSIONS ||--o{ FILES : attaches
  GROUPS ||--o{ MEETS : holds
  MEETS ||--o{ ATTENDANCE : records
  MEETS ||--o{ INCIDENTS : logs
  ATTENDANCE ||--o| CONSENTS : needs
  PEOPLE ||--o| VOLUNTEER_RECORDS : has
  VOLUNTEER_RECORDS ||--o{ REFERENCES : collects
  VOLUNTEER_RECORDS ||--o{ DBS_CHECKS : records
  PEOPLE ||--o{ TRAINING_COMPLETIONS : earns
  COURSES ||--o{ COURSE_VERSIONS : publishes
  MAILBOXES ||--o{ MAIL_THREADS : holds
  MAIL_THREADS ||--o{ MAIL_MESSAGES : contains
  MAIL_MESSAGES ||--o{ FILES : attaches
  LISTS ||--o{ LIST_MEMBERSHIPS : has
  CONTACTS ||--o{ LIST_MEMBERSHIPS : joins
  CAMPAIGNS }o--|| LISTS : sends_to
  PAGES ||--o{ PAGE_VERSIONS : publishes
```

## 4.4 People, roles and access (DB)

```sql
-- One row per person with an account (adults only, by invitation). M2a.
-- Before M2a, admins are identified by their Access `sub` only.
CREATE TABLE people (
  id            TEXT PRIMARY KEY,
  call_name     TEXT NOT NULL CHECK (length(call_name) BETWEEN 1 AND 60),
  email         TEXT NOT NULL,                 -- sign-in and operational mail only
  email_norm    TEXT NOT NULL UNIQUE,          -- lower-cased, for lookups
  access_sub    TEXT UNIQUE,                   -- Cloudflare Access subject, to join Access and app identities
  status        TEXT NOT NULL CHECK (status IN ('invited','active','suspended','closed')),
  created_at    INTEGER NOT NULL,
  closed_at     INTEGER,
  purpose       TEXT NOT NULL DEFAULT 'accounts',
  delete_after  INTEGER NOT NULL               -- far future while active; closed_at + 30 days (P3)
) STRICT;

-- Roles add up (P4). group_id is set for group-scoped roles only.
CREATE TABLE role_assignments (
  id          TEXT PRIMARY KEY,
  person_id   TEXT NOT NULL REFERENCES people(id),
  role        TEXT NOT NULL CHECK (role IN (
                'organiser','deputy_organiser','group_safeguarding_contact',
                'central_team','secretary','treasurer','chair',
                'safeguarding_lead','safeguarding_deputy','independent_trustee',
                'trustee','developer','privacy_lead')),
  group_id    TEXT REFERENCES groups(id),
  starts_at   INTEGER NOT NULL,
  ends_at     INTEGER,                         -- set when the person leaves the role; access ends the same day
  granted_by  TEXT NOT NULL,                   -- actor id
  CHECK ((role IN ('organiser','deputy_organiser','group_safeguarding_contact')) = (group_id IS NOT NULL))
) STRICT;

CREATE TABLE invitations (
  id           TEXT PRIMARY KEY,
  email        TEXT NOT NULL,
  roles_json   TEXT NOT NULL,                  -- the role assignments to create on acceptance
  token_hash   TEXT NOT NULL UNIQUE,           -- SHA-256 of a 128-bit token
  expires_at   INTEGER NOT NULL,               -- 7 days
  invited_by   TEXT NOT NULL,
  used_at      INTEGER,
  purpose      TEXT NOT NULL DEFAULT 'accounts',
  delete_after INTEGER NOT NULL                -- expires_at + 30 days
) STRICT;

CREATE TABLE passkeys (
  id              TEXT PRIMARY KEY,            -- credential id (base64url)
  person_id       TEXT NOT NULL REFERENCES people(id),
  public_key      BLOB NOT NULL,
  sign_count      INTEGER NOT NULL,
  transports      TEXT,
  prf_capable     INTEGER NOT NULL DEFAULT 0,  -- needed for safeguarding and vault unlock (M2c)
  nickname        TEXT CHECK (length(nickname) <= 40),  -- "Phone", chosen by the person
  created_at      INTEGER NOT NULL,
  last_used_at    INTEGER
) STRICT;

CREATE TABLE sessions (
  id_hash       TEXT PRIMARY KEY,              -- SHA-256 of the cookie value; the cookie holds the raw value
  person_id     TEXT NOT NULL REFERENCES people(id),
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL,              -- 7 days everyday roles, 12 hours sensitive roles (P5)
  step_up_at    INTEGER                        -- last fresh passkey check, for sensitive actions
) STRICT;
```

KV holds email sign-in tokens (`signin:<sha256>` with 15-minute TTL, single use) and WebAuthn challenges (`webauthn:<id>`, 5 minutes).

## 4.5 Audit and outbox (DB)

```sql
CREATE TABLE audit_log (
  id            TEXT PRIMARY KEY,
  at            INTEGER NOT NULL,
  actor_id      TEXT NOT NULL,                 -- person id, Access sub, 'bot', 'system' or 'migration'
  action        TEXT NOT NULL,                 -- from a fixed list in code, e.g. 'view_submissions'
  target_table  TEXT NOT NULL,
  target_id     TEXT,                          -- never content from the row
  category      TEXT NOT NULL CHECK (category IN ('general','safeguarding','money','people','security')),
  prev_hash     TEXT NOT NULL,                 -- hash chain for tamper evidence
  hash          TEXT NOT NULL,                 -- SHA-256(prev_hash || canonical row)
  delete_after  INTEGER NOT NULL               -- per category, see 15 Privacy (D-13)
) STRICT;
-- Triggers: refuse UPDATE; refuse DELETE unless delete_after < unixepoch().

CREATE TABLE outbox (
  id            TEXT PRIMARY KEY,
  kind          TEXT NOT NULL CHECK (kind IN ('email','bot_event','campaign_batch','job')),
  payload_json  TEXT NOT NULL CHECK (length(payload_json) <= 8192),  -- ids, not content, where possible
  created_at    INTEGER NOT NULL,
  available_at  INTEGER NOT NULL,
  attempts      INTEGER NOT NULL DEFAULT 0,
  done_at       INTEGER,
  last_error    TEXT,                          -- a code only
  delete_after  INTEGER NOT NULL               -- done_at + 7 days, or created_at + 30 days
) STRICT;
```

Audit visibility follows P4 and Ezra's review: the chair and independent trustee see `general`, `money`, `people` and `security` entries; `safeguarding` entries are visible to the lead, deputy and independent trustee, and the chair sees only their count.

## 4.6 Forms, rounds and submissions (DB)

Kept from ADR-0010 and the merged migrations, extended for rounds, approvals, statuses and files.

```sql
CREATE TABLE forms (
  id              TEXT PRIMARY KEY,
  slug            TEXT NOT NULL UNIQUE COLLATE NOCASE
                  CHECK (length(slug) <= 32 AND slug GLOB '[a-z0-9-]*'),
  kind            TEXT NOT NULL CHECK (kind IN ('form','application','internal')),
  audience        TEXT NOT NULL CHECK (audience IN ('public','signed_in')),
  status          TEXT NOT NULL CHECK (status IN ('draft','open','closed')),
  current_version INTEGER,
  owner_role      TEXT NOT NULL,               -- P4 role that manages it
  created_at      INTEGER NOT NULL
) STRICT;

CREATE TABLE form_versions (                   -- never changed (trigger)
  form_id         TEXT NOT NULL REFERENCES forms(id),
  version         INTEGER NOT NULL,
  purpose         TEXT NOT NULL,               -- key in shared/privacy/purposes.ts
  definition_json TEXT NOT NULL,               -- shared/forms/definition.ts, size-capped
  text_json       TEXT NOT NULL,               -- admin text per locale: { "en-GB": {...}, "cy": {...} }
  published_at    INTEGER NOT NULL,
  published_by    TEXT NOT NULL,
  approved_by     TEXT,                        -- second approver, when the publish checks required one
  PRIMARY KEY (form_id, version)
) STRICT;

CREATE TABLE form_drafts (
  form_id         TEXT PRIMARY KEY REFERENCES forms(id),
  purpose         TEXT,
  definition_json TEXT NOT NULL,
  text_json       TEXT NOT NULL,
  saved_at        INTEGER NOT NULL,
  saved_by        TEXT NOT NULL
) STRICT;

CREATE TABLE form_approvals (                  -- second approval of a specific draft hash
  id              TEXT PRIMARY KEY,
  form_id         TEXT NOT NULL REFERENCES forms(id),
  draft_hash      TEXT NOT NULL,               -- SHA-256 of purpose + definition + text
  requested_by    TEXT NOT NULL,
  approved_by     TEXT,
  decided_at      INTEGER,
  outcome         TEXT CHECK (outcome IN ('approved','refused')),
  CHECK (approved_by IS NULL OR approved_by <> requested_by)
) STRICT;

CREATE TABLE rounds (                          -- replaces APPLY_ROUND_CLOSES_AT
  id              TEXT PRIMARY KEY,
  form_id         TEXT NOT NULL REFERENCES forms(id),
  opens_at        INTEGER NOT NULL,
  closes_at       INTEGER,                     -- null until the founder or board sets it
  created_by      TEXT NOT NULL
) STRICT;

CREATE TABLE form_submissions (
  id              TEXT PRIMARY KEY,
  form_id         TEXT NOT NULL REFERENCES forms(id),
  form_version    INTEGER NOT NULL,
  round_id        TEXT REFERENCES rounds(id),
  submission_id   TEXT NOT NULL UNIQUE,        -- client idempotency key
  submitted_by    TEXT REFERENCES people(id),  -- signed-in forms only
  group_id        TEXT REFERENCES groups(id),  -- group-scoped forms (attendance, incidents)
  call_name       TEXT CHECK (length(call_name) <= 60),
  email           TEXT CHECK (length(email) <= 254),
  answers_json    TEXT NOT NULL CHECK (length(answers_json) <= 65536),
  sealed_json     TEXT,                        -- standard-tier encrypted fields, when the purpose needs it
  status          TEXT NOT NULL,               -- from the form's status list, e.g. 'new','replied','outcome_told'
  received_at     INTEGER NOT NULL,
  purpose         TEXT NOT NULL,
  delete_after    INTEGER NOT NULL
) STRICT;

CREATE TABLE submission_events (               -- status changes, replies, assignments
  id              TEXT PRIMARY KEY,
  submission_id   TEXT NOT NULL REFERENCES form_submissions(id) ON DELETE CASCADE,
  at              INTEGER NOT NULL,
  actor_id        TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('status','reply_sent','note','assigned')),
  value           TEXT CHECK (length(value) <= 4000)   -- a status code or an internal note
) STRICT;

CREATE TABLE files (                           -- R2 index, shared by forms, mail, training, money
  id              TEXT PRIMARY KEY,
  r2_key          TEXT NOT NULL UNIQUE,        -- random
  owner_table     TEXT NOT NULL,
  owner_id        TEXT NOT NULL,
  media_type      TEXT NOT NULL,               -- from an allow-list, checked by magic bytes
  bytes           INTEGER NOT NULL CHECK (bytes <= 10485760),
  original_name   TEXT CHECK (length(original_name) <= 120),
  created_at      INTEGER NOT NULL,
  purpose         TEXT NOT NULL,
  delete_after    INTEGER NOT NULL             -- follows its owner
) STRICT;
```

`hello_messages` and `applications` are copied into `form_submissions` already (migrations 0005 and 0006) and dropped at ADR-0010 phase C after a reconciliation check.

## 4.7 Pages (DB)

```sql
CREATE TABLE pages (
  id              TEXT PRIMARY KEY,
  path            TEXT NOT NULL UNIQUE,        -- under a fixed prefix: /pages/..., /policies/..., /roles/<slug>
  kind            TEXT NOT NULL CHECK (kind IN ('page','policy','role','summary')),
  status          TEXT NOT NULL CHECK (status IN ('draft','published','withdrawn')),
  current_version INTEGER,
  linked_form_id  TEXT REFERENCES forms(id)    -- role pages link their application
) STRICT;

CREATE TABLE page_versions (                   -- never changed
  page_id         TEXT NOT NULL REFERENCES pages(id),
  version         INTEGER NOT NULL,
  body_json       TEXT NOT NULL,               -- block structure per locale, safe Markdown subset, no HTML
  published_at    INTEGER NOT NULL,
  published_by    TEXT NOT NULL,
  adopted_note    TEXT,                        -- e.g. "Adopted by the board, 12 Jan 2027" for policies
  PRIMARY KEY (page_id, version)
) STRICT;
```

## 4.8 Mail (DB)

```sql
CREATE TABLE mail_domains (id TEXT PRIMARY KEY, domain TEXT NOT NULL UNIQUE, sending INTEGER NOT NULL, receiving INTEGER NOT NULL) STRICT;

CREATE TABLE mailboxes (
  id           TEXT PRIMARY KEY,
  address      TEXT NOT NULL UNIQUE,           -- hello@, trustees@, privacy@ ...
  kind         TEXT NOT NULL CHECK (kind IN ('shared','safeguarding','no_reply')),
  purpose      TEXT NOT NULL,                  -- P3 purpose for its messages
  reader_roles TEXT NOT NULL,                  -- JSON list, narrowed from the purpose's readers
  status       TEXT NOT NULL CHECK (status IN ('active','reject'))
) STRICT;

CREATE TABLE mailbox_aliases (alias TEXT PRIMARY KEY, mailbox_id TEXT NOT NULL REFERENCES mailboxes(id)) STRICT;

CREATE TABLE routing_rules (
  id          TEXT PRIMARY KEY,
  mailbox_id  TEXT NOT NULL REFERENCES mailboxes(id),
  priority    INTEGER NOT NULL,
  field       TEXT NOT NULL CHECK (field IN ('from','to','subject','body')),
  operator    TEXT NOT NULL CHECK (operator IN ('contains','equals','starts_with','ends_with')),
  value       TEXT NOT NULL CHECK (length(value) <= 200),
  action      TEXT NOT NULL CHECK (action IN ('file','reject')),   -- never forward
  folder      TEXT CHECK (length(folder) <= 40)
) STRICT;

CREATE TABLE mail_threads (
  id            TEXT PRIMARY KEY,
  mailbox_id    TEXT NOT NULL REFERENCES mailboxes(id),
  subject       TEXT,
  folder        TEXT NOT NULL DEFAULT 'inbox',
  status        TEXT NOT NULL CHECK (status IN ('open','replied','closed')),
  assigned_to   TEXT REFERENCES people(id),
  last_at       INTEGER NOT NULL,
  purpose       TEXT NOT NULL,
  delete_after  INTEGER NOT NULL
) STRICT;

CREATE TABLE mail_messages (
  id            TEXT PRIMARY KEY,
  thread_id     TEXT NOT NULL REFERENCES mail_threads(id) ON DELETE CASCADE,
  direction     TEXT NOT NULL CHECK (direction IN ('in','out')),
  from_addr     TEXT NOT NULL,
  to_addrs      TEXT NOT NULL,                 -- JSON list
  subject       TEXT,
  sent_at       INTEGER,
  message_id    TEXT,
  in_reply_to   TEXT,
  references_   TEXT,
  auth_spf      TEXT, auth_dkim TEXT, auth_dmarc TEXT,   -- verdicts only, never header text
  spoof_flag    INTEGER NOT NULL DEFAULT 0,
  text_body     TEXT CHECK (length(text_body) <= 262144),
  html_body     TEXT CHECK (length(html_body) <= 524288),  -- sanitised on store
  sent_by       TEXT REFERENCES people(id),    -- outbound only
  purpose       TEXT NOT NULL,
  delete_after  INTEGER NOT NULL
) STRICT;

CREATE TABLE email_log (                       -- kept from ADR-0006: HMAC only
  id TEXT PRIMARY KEY, to_hmac TEXT NOT NULL, template_id TEXT NOT NULL,
  sent_at INTEGER NOT NULL, result TEXT, delete_after INTEGER NOT NULL
) STRICT;

CREATE TABLE suppressions (                    -- our own decisions, HMAC only (needs its P3 row first)
  addr_hmac TEXT PRIMARY KEY, reason TEXT NOT NULL CHECK (reason IN ('unsubscribed','hard_bounce','complaint','erasure')),
  at INTEGER NOT NULL, purpose TEXT NOT NULL, delete_after INTEGER NOT NULL
) STRICT;

CREATE TABLE templates (id TEXT PRIMARY KEY, key TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK (kind IN ('receipt','reply','campaign','system')), current_version INTEGER) STRICT;
CREATE TABLE template_versions (template_id TEXT, version INTEGER, subject_json TEXT, body_json TEXT, published_at INTEGER, published_by TEXT, PRIMARY KEY (template_id, version)) STRICT;

CREATE TABLE lists (
  id TEXT PRIMARY KEY, key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('newsletter','group','volunteers')),
  group_id TEXT REFERENCES groups(id),
  purpose TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('closed','open'))  -- closed until area 5 decides
) STRICT;

CREATE TABLE contacts (
  id TEXT PRIMARY KEY, email TEXT NOT NULL, email_norm TEXT NOT NULL UNIQUE,
  person_id TEXT REFERENCES people(id),        -- for the volunteers list, membership follows roles
  purpose TEXT NOT NULL, delete_after INTEGER NOT NULL
) STRICT;

CREATE TABLE list_memberships (
  list_id TEXT NOT NULL REFERENCES lists(id), contact_id TEXT NOT NULL REFERENCES contacts(id),
  state TEXT NOT NULL CHECK (state IN ('pending','confirmed')),
  requested_at INTEGER NOT NULL, confirmed_at INTEGER,
  confirm_token_hash TEXT, confirm_expires_at INTEGER,
  delete_after INTEGER NOT NULL,               -- pending: requested_at + 7 days (pending area 5)
  PRIMARY KEY (list_id, contact_id)
) STRICT;

CREATE TABLE campaigns (
  id TEXT PRIMARY KEY, list_id TEXT NOT NULL REFERENCES lists(id),
  subject_json TEXT NOT NULL, body_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft','awaiting_check','approved','sending','sent','cancelled')),
  created_by TEXT NOT NULL, checked_by TEXT, sent_at INTEGER,
  archive_public INTEGER NOT NULL DEFAULT 0,   -- newsletter campaigns only
  CHECK (checked_by IS NULL OR checked_by <> created_by)
) STRICT;
```

No per-person record of who received which campaign is kept beyond `email_log` (30 days, HMAC) and `suppressions`.

## 4.9 Groups, meets, attendance and incidents (DB)

```sql
CREATE TABLE groups (
  id            TEXT PRIMARY KEY,
  slug          TEXT NOT NULL UNIQUE COLLATE NOCASE,
  public_name   TEXT NOT NULL,                 -- e.g. "Kinmeet Leeds"
  area          TEXT NOT NULL,                 -- town or city, public
  nation        TEXT NOT NULL CHECK (nation IN ('england','wales','scotland','northern_ireland')),
  status        TEXT NOT NULL CHECK (status IN ('proposed','approved','paused','closed')),
  discord_channel_id TEXT,
  approved_at   INTEGER, approved_by TEXT,     -- a trustee decision (F4)
  page_id       TEXT REFERENCES pages(id)
) STRICT;

CREATE TABLE meets (
  id            TEXT PRIMARY KEY,
  group_id      TEXT NOT NULL REFERENCES groups(id),
  title         TEXT NOT NULL CHECK (length(title) <= 80),
  kind          TEXT NOT NULL CHECK (kind IN ('walk','games','picnic','crafts','other')),
  starts_at     INTEGER NOT NULL,
  ends_at       INTEGER NOT NULL,
  place_name    TEXT NOT NULL,                 -- a public place only (F1)
  meeting_point TEXT,                          -- shown publicly or not, per D-27
  notes         TEXT CHECK (length(notes) <= 1000),
  status        TEXT NOT NULL CHECK (status IN ('draft','published','cancelled','finished')),
  published_at  INTEGER, updated_at INTEGER NOT NULL, created_by TEXT NOT NULL
) STRICT;
-- Meets hold no personal data and are not deleted by retention; finished meets are archived after 2 years.

CREATE TABLE attendance (                      -- M2b; needs its P3 row (D-28)
  id            TEXT PRIMARY KEY,
  meet_id       TEXT NOT NULL REFERENCES meets(id),
  call_name     TEXT NOT NULL CHECK (length(call_name) <= 60),
  age_band      TEXT NOT NULL CHECK (age_band IN ('under_16','16_17','18_plus')),
  with_adult    TEXT,                          -- call name of the parent or carer present, for under-16s
  present       INTEGER NOT NULL DEFAULT 0,
  consent_id    TEXT REFERENCES consents(id),
  purpose       TEXT NOT NULL, delete_after INTEGER NOT NULL   -- meet + 30 days unless an incident needs it
) STRICT;

CREATE TABLE consents (                        -- 16 and 17 year olds (SG1); standard-tier encrypted contact fields
  id            TEXT PRIMARY KEY,
  group_id      TEXT NOT NULL REFERENCES groups(id),
  young_person_call_name TEXT NOT NULL,
  sealed_json   TEXT NOT NULL,                 -- parent or carer name and contact, standard tier
  given_at      INTEGER NOT NULL,
  valid_until   INTEGER NOT NULL,              -- while attending, reviewed yearly
  purpose       TEXT NOT NULL, delete_after INTEGER NOT NULL   -- last attendance + 3 months
) STRICT;

CREATE TABLE incidents (
  id            TEXT PRIMARY KEY,
  meet_id       TEXT NOT NULL REFERENCES meets(id),
  kind          TEXT NOT NULL CHECK (kind IN ('injury','first_aid','near_miss','lost_property','other')),
  sealed_json   TEXT NOT NULL,                 -- description; may hold health data, standard tier
  involves_child INTEGER NOT NULL,
  recorded_by   TEXT NOT NULL, recorded_at INTEGER NOT NULL,
  purpose       TEXT NOT NULL, delete_after INTEGER NOT NULL   -- 3 years, or until an injured child turns 21 (P3 draft)
) STRICT;
```

Many of these are filled through the forms engine (DP1): "start a group", the consent form for parents or carers, and the incident form are stored forms whose purposes write to these typed tables through a **form sink** (see [07.2](07-forms-engine.md#72-what-a-form-can-do), "Outcome actions", which replace sinks).

## 4.10 People records: trustees, volunteers and training (DB)

```sql
CREATE TABLE trustee_records (                 -- M2a; P3 draft rows for trustee records
  id TEXT PRIMARY KEY, person_id TEXT NOT NULL REFERENCES people(id),
  application_id TEXT REFERENCES form_submissions(id),
  stage TEXT NOT NULL CHECK (stage IN ('offered','declarations','checks','appointed','stepped_down')),
  sealed_json TEXT,                            -- legal details after an offer (standard tier), secretary only
  appointed_at INTEGER, stepped_down_at INTEGER,
  purpose TEXT NOT NULL, delete_after INTEGER NOT NULL   -- while serving, then 6 years (P3 draft)
) STRICT;

CREATE TABLE volunteer_records (               -- M2b
  id TEXT PRIMARY KEY, person_id TEXT REFERENCES people(id),
  application_id TEXT NOT NULL REFERENCES form_submissions(id),
  role_sought TEXT NOT NULL, group_id TEXT REFERENCES groups(id),
  stage TEXT NOT NULL CHECK (stage IN ('applied','references','interview','declaration','dbs','training','ready','active','left','withdrawn')),
  sealed_json TEXT,                            -- interview notes, code of conduct signed date; standard tier
  purpose TEXT NOT NULL, delete_after INTEGER NOT NULL   -- 6 years after leaving (P3 draft)
) STRICT;

CREATE TABLE volunteer_references (
  id TEXT PRIMARY KEY, volunteer_id TEXT NOT NULL REFERENCES volunteer_records(id),
  referee_sealed_json TEXT NOT NULL,           -- referee name and contact (standard tier)
  response_sealed_json TEXT,                   -- what they said (standard tier)
  requested_at INTEGER, received_at INTEGER,
  purpose TEXT NOT NULL, delete_after INTEGER NOT NULL
) STRICT;

CREATE TABLE dbs_checks (                      -- seen, date, outcome only (SG4); never a certificate copy
  id TEXT PRIMARY KEY, person_id TEXT NOT NULL REFERENCES people(id),
  level TEXT NOT NULL CHECK (level IN ('basic','standard','enhanced')),
  seen_at INTEGER NOT NULL,
  outcome_sealed TEXT NOT NULL,                -- 'clear' or 'information_disclosed', standard tier; lead and deputy only
  renew_by INTEGER NOT NULL,                   -- seen_at + 3 years
  purpose TEXT NOT NULL, delete_after INTEGER NOT NULL
) STRICT;

CREATE TABLE courses (id TEXT PRIMARY KEY, key TEXT NOT NULL UNIQUE, audience_roles TEXT NOT NULL, required_for TEXT, renew_months INTEGER, current_version INTEGER) STRICT;
CREATE TABLE course_versions (course_id TEXT, version INTEGER, content_json TEXT NOT NULL, test_json TEXT, pass_mark INTEGER, published_at INTEGER, published_by TEXT, PRIMARY KEY (course_id, version)) STRICT;

CREATE TABLE training_completions (
  id TEXT PRIMARY KEY, person_id TEXT NOT NULL REFERENCES people(id),
  course_id TEXT NOT NULL, course_version INTEGER NOT NULL,
  completed_at INTEGER NOT NULL, score INTEGER, passed INTEGER NOT NULL,
  external_cert_seen_at INTEGER,               -- for external courses (S8): seen and date only
  expires_at INTEGER,
  purpose TEXT NOT NULL, delete_after INTEGER NOT NULL
) STRICT;
```

## 4.11 Safeguarding, vault, money, governance and bot

These are designed in their own sections, with full schemas there:

| Area                 | Tables                                                                                                                                         | Database          | Section                                                          |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ---------------------------------------------------------------- |
| Interim store        | `safeguarding_items`                                                                                                                           | `DB` until sunset | [09](09-safeguarding.md#94-the-interim-store-until-m2c)          |
| Safeguarding records | `sg_key_holders`, `sg_reports`, `sg_cases`, `sg_entries`, `sg_key_wraps`, `sg_counts`, `sg_audit_view`                                         | `SG_DB`           | [09](09-safeguarding.md#95-m2c-records-encrypted-in-the-browser) |
| Vault                | `vault_accounts`, `vault_items`, `vault_collections`, `vault_members`, `vault_emergency`                                                       | `VAULT_DB`        | [12](12-password-vault.md)                                       |
| Money                | `ledger_categories`, `ledger_entries`, `bank_connections`, `bank_transactions`, `expense_claims` (a form sink), `payments`, `period_summaries` | `DB`              | [11](11-money-and-governance.md)                                 |
| Governance           | `surveys`, `survey_tokens`, `survey_answers`, `votes`, `ballots`, `breach_log`, `rights_requests`                                              | `DB`              | [11](11-money-and-governance.md)                                 |
| Bot                  | `discord_links`, `bot_keys` (key ids only; secrets are Worker secrets)                                                                         | `DB`              | [13](13-discord-bot-api.md)                                      |

## 4.12 Retention registry

The retention job does not list tables by hand. A registry in code (`server/tasks/retention/registry.ts`) names every table with `delete_after` and how to delete it (plain delete, or delete with its R2 files). A unit test fails if any table in any migration has a `delete_after` column but is missing from the registry, or if a registry entry has no retention test.

```ts
// server/tasks/retention/registry.ts (pseudocode)
export const registry: RetentionEntry[] = [
  { table: 'form_submissions', db: 'DB', files: true },
  { table: 'mail_threads', db: 'DB', files: true, cascade: ['mail_messages'] },
  { table: 'email_log', db: 'DB' },
  { table: 'audit_log', db: 'DB', guard: 'db_clock' }, // trigger re-checks the time
  { table: 'outbox', db: 'DB' },
  // ... one entry per table; safeguarding tables are deliberately absent until area 2 sets retention
]
```

## 4.13 Migration policy

- One migration per change, forward only; a fix is a new migration.
- Every migration that copies or reshapes personal data has a migration test showing ids and `delete_after` are unchanged.
- Destructive steps (`DROP TABLE`) come in a later migration than the switch-over, after a reconciliation check.
- Migrations run on the shared Preview database only from builds of `main`, and on live only in the live build's deploy command. Never by hand against live.
