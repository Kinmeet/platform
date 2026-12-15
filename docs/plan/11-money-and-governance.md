# 11 Money and governance

[Back to the index](00-index.md)

Both are M3 (after registration), except board decisions and the breach and rights logs, which are needed earlier.

## 11.1 Money (M3)

Implements S6 and F5. Receipts-and-payments accounts suit a small CIO (under the £250,000 threshold for accruals accounts).

```sql
CREATE TABLE ledger_categories (id TEXT PRIMARY KEY, key TEXT UNIQUE, kind TEXT CHECK (kind IN ('receipt','payment')), restricted INTEGER, public_label TEXT) STRICT;

CREATE TABLE ledger_entries (
  id TEXT PRIMARY KEY, at INTEGER NOT NULL, amount_pence INTEGER NOT NULL,       -- positive receipts, negative payments
  category_id TEXT NOT NULL REFERENCES ledger_categories(id), group_id TEXT REFERENCES groups(id),
  fund TEXT NOT NULL DEFAULT 'unrestricted',
  description TEXT CHECK (length(description) <= 200),                            -- no personal names
  bank_transaction_id TEXT REFERENCES bank_transactions(id), expense_claim_id TEXT,
  created_by TEXT NOT NULL, purpose TEXT NOT NULL DEFAULT 'accounts', delete_after INTEGER NOT NULL   -- 6 years (P3 draft)
) STRICT;

CREATE TABLE bank_connections (id TEXT PRIMARY KEY, provider TEXT, consent_expires_at INTEGER, status TEXT) STRICT;   -- tokens are secrets, not rows

CREATE TABLE bank_transactions (
  id TEXT PRIMARY KEY, connection_id TEXT, booked_at INTEGER, amount_pence INTEGER,
  counterparty_sealed TEXT,           -- names can be personal: sealed
  reference_sealed TEXT, matched INTEGER NOT NULL DEFAULT 0,
  purpose TEXT NOT NULL DEFAULT 'bank_transactions', delete_after INTEGER NOT NULL
) STRICT;

CREATE TABLE expense_claims (
  id TEXT PRIMARY KEY, submission_id TEXT NOT NULL, claimant_id TEXT NOT NULL, group_id TEXT,
  amount_pence INTEGER NOT NULL, category_id TEXT NOT NULL,
  status TEXT CHECK (status IN ('submitted','approved','refused','paid')),
  approved_by TEXT, paid_at INTEGER,
  CHECK (approved_by IS NULL OR approved_by <> claimant_id),
  purpose TEXT NOT NULL DEFAULT 'expenses', delete_after INTEGER NOT NULL
) STRICT;
```

- **Bank feeds** through an FCA-authorised account information service provider if Kinmeet's bank supports it (S6); the provider is a processor listed in the privacy notice. Read-only consent, renewed every 90 days. Without a feed, the treasurer imports a CSV.
- **Expenses**: claim form with receipt photo (sink `expense_claim`, `file` field); approved by the treasurer, or by the chair when the treasurer claims (D-21); paid by bank transfer outside the platform and marked paid.
- **Quarterly summaries** (F5): generated from ledger categories, reviewed by the treasurer, published as a page. Never bank statements or names.
- **Annual accounts**: export of receipts and payments by fund for the independent examiner.
- **Money over the spending limit** is a reserved matter (F4): the ledger requires a linked board decision id for payments over the limit.

## 11.2 Board decisions (M2a)

```sql
CREATE TABLE board_decisions (
  id TEXT PRIMARY KEY, decided_at INTEGER NOT NULL, title TEXT NOT NULL,
  kind TEXT CHECK (kind IN ('reserved','delegated','urgent_safeguarding')),
  summary_public TEXT,                -- for the open-by-default summary (F5); null if it cannot be published
  detail_sealed TEXT,                 -- minutes extract (standard tier)
  quorum_met INTEGER NOT NULL, votes_for INTEGER, votes_against INTEGER, abstain INTEGER,
  links_json TEXT                     -- the group, organiser appointment, payment, form approval it authorises
) STRICT;
```

Approving groups, organiser appointments, payments over the limit and adopting policies link to a board decision. Decision summaries are published on "how we are run".

## 11.3 Surveys and open-meeting votes (M3)

- Anonymous surveys (F4 community voice): a form with `sink: 'survey'`, sent with one-time tokens so each person answers once without the answer being linked to them. The token table and the answer table share nothing.

```sql
CREATE TABLE survey_tokens (survey_id TEXT, token_hash TEXT PRIMARY KEY, used INTEGER NOT NULL DEFAULT 0, delete_after INTEGER NOT NULL) STRICT;
CREATE TABLE survey_answers (id TEXT PRIMARY KEY, survey_id TEXT, answers_json TEXT, delete_after INTEGER NOT NULL) STRICT;  -- no token, no time finer than the day
```

- Results are shown only when at least 5 answers exist, to protect anonymity.
- Open-meeting votes use the same mechanism with a published count.

## 11.4 Breach log and rights requests (M1)

Needed from the first public form (P8 draft).

```sql
CREATE TABLE breach_log (id TEXT PRIMARY KEY, found_at INTEGER, summary_sealed TEXT, risk TEXT CHECK (risk IN ('none','low','high')),
  ico_told_at INTEGER, people_told_at INTEGER, charity_commission_told_at INTEGER, closed_at INTEGER) STRICT;
CREATE TABLE rights_requests (id TEXT PRIMARY KEY, received_at INTEGER, kind TEXT CHECK (kind IN ('access','erasure','rectification','objection','restriction','portability')),
  due_at INTEGER, status TEXT, closed_at INTEGER, purpose TEXT NOT NULL DEFAULT 'rights_requests', delete_after INTEGER NOT NULL) STRICT;
```

- Breach steps (P8): contain, assess within 24 hours, ICO within 72 hours if reportable, tell people if high risk, serious incident report to the Charity Commission when registered. D-32 asks whether the log lives in the platform (recommended) or offline.
- Rights requests: due one month from receipt; the "find everything about this email" tool searches every table that holds an email (registry from section 4.12) and produces an export for the secretary to check before sending. Safeguarding records are handled by the lead separately.
