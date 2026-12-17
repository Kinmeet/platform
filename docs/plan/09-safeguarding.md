# 09 Safeguarding

[Back to the index](00-index.md)

_Update, 15 December 2026: all personal data is now encrypted by default ([22](22-encryption-by-default.md)), so safeguarding isn't special in *being* protected. It's special only in who can read it: it's in the sealed tier, as 9.5 describes, with ML-KEM-768 added to the key wrapping and ML-DSA-65 to the entry signatures. Passkeys come from the platform (RP ID `kinmeet.org.uk`), not from Kinmeet mail. Until `safeguarding@` moves into the platform (first in [08.5](08-mail-platform.md#85-migration-chunks) chunk 4), it's a locked plain-text inbox in Kinmeet mail, which is a second recorded interim exception._

This section turns SG3, SG6 and SG7, the interim lead and interim store decisions, S4 and P5 (draft) into platform design. It does not set safeguarding practice; that is area 2's documents (SG-01 to SG-16). Where the platform needs a practice answer that area 2 has not given, it is listed in [20](20-open-decisions.md).

## 9.1 Principles

1. **Emergency first.** Every concern route opens with "if someone is in danger now, call 999" and the NSPCC, Childline and police non-emergency numbers.
2. **Only the lead and deputy can read records** (SG6). From M2c the server, the developer and other trustees cannot decrypt them. Until then the interim exception in 9.4 applies.
3. **Every free-text route has a hand-over** to safeguarding that admins cannot switch off (DP9).
4. **The board sees numbers only** (anonymised counts), and the chair sees only a count of safeguarding audit entries.
5. **Nothing real goes into M2c storage before the outside security review.**

## 9.2 Routes into safeguarding

```mermaid
flowchart LR
  A[Say hello form or any public form] -->|reader presses pass to safeguarding| HO[Hand-over]
  B[Shared mailbox message] -->|pass to safeguarding| HO
  C[Report a concern form M2c] -->|encrypted in the browser| SG[(SG_DB)]
  D[safeguarding@ M2c] -->|encrypted on arrival| SG
  E[Organiser or contact in person, portal concern form M2c] -->|encrypted in the browser| SG
  F[Discord moderators] -->|use the concern form| C
  HO -->|before M2c| IS[(Interim store safeguarding_items)]
  HO -->|from M2c| SG
  IS -->|sunset migration| SG
```

## 9.3 Interim period (now to M2c)

- The founder is interim safeguarding lead.
- The only routes are: hand-over from forms and shared mailboxes (into the interim store); email to the founder's role address only if D-07 allows; in person.
- Go-live condition 2: SG-03 section 4 (inbox disclosures) adopted or an interim note in place before any public form opens.

## 9.4 The interim store (until M2c)

```sql
CREATE TABLE safeguarding_items (
  id              TEXT PRIMARY KEY,         -- HMAC of the source id, so the source cannot be found from it (review must-fix)
  key_version     TEXT NOT NULL,            -- 'v1'
  iv              BLOB NOT NULL,
  ciphertext      BLOB NOT NULL,            -- AES-256-GCM of { source_kind, received_at, original message }
  handed_over_at  INTEGER NOT NULL,
  handed_over_by  TEXT NOT NULL
) STRICT;
-- Triggers: refuse UPDATE; refuse DELETE except from the sunset migration (guarded by a one-row 'sunset_allowed' flag).
-- No delete_after: no automatic deletion (founder's decision, 26 Oct).
```

```ts
// server/safeguarding/interim.ts (pseudocode)
const key = await importKey(env.SAFEGUARDING_KEY)   // "v1." prefix + 32 bytes base64; missing key -> fail closed
const aad = utf8(`${id}|v1`)                        // binds the id and key version
const { iv, ciphertext } = await aesGcmEncrypt(key, plaintext, aad)

async function handOver(source) {
  await audit('safeguarding.hand_over', source.id)                         // audit first
  await sgInsert({ id: hmacId(source.id), ... })                          // 1 insert
  const back = await sgRead(id); assert(decrypt(back) equals plaintext)   // 2 verify
  await deleteSource(source)                                              // 3 delete general copy, leave tombstone
}
async function open(id) { await audit('safeguarding.open', id); return decrypt(await sgRead(id)) }  // audit before open
```

- Only people with `safeguarding.read` (the lead, and the deputy once appointed) reach `/safeguarding`, after a fresh passkey check. Reading is audited before the content is returned. No export, no search, no bulk view.
- `SAFEGUARDING_KEY` is set on live by the founder only, with an offline copy. Staging uses a made-up key and made-up data.
- Accepted risk (recorded by the founder): code running on live could in principle decrypt; this is controlled by reviews and the founder's accepted build-token risk, not by the protected branch alone (wording agreed 27 Oct).

### Sunset at M2c

```mermaid
flowchart TD
  S1[Lead and deputy key pairs created and recovery key sealed] --> S2[Outside security review passed]
  S2 --> S3[Lead opens the migration screen]
  S3 --> S4[For each item: server decrypts with SAFEGUARDING_KEY and sends plaintext to the lead's browser over the session]
  S4 --> S5[Browser re-encrypts to lead, deputy and recovery public keys, posts to SG_DB]
  S5 --> S6[Server checks count and hashes match, lead confirms]
  S6 --> S7[Set sunset_allowed, delete all safeguarding_items, drop table in next migration]
  S7 --> S8[Founder deletes SAFEGUARDING_KEY secret and destroys the offline copy, recorded in the audit log]
```

If M2c slips past the first meet, the decision goes back to the founder (recorded condition).

## 9.5 M2c: records encrypted in the browser

### Keys

- Each key holder (lead, deputy) has an X25519 key pair for encryption and an Ed25519 key pair for signing entries. Private keys are wrapped with a key derived from their passkey's **PRF** output (WebAuthn PRF extension), or from a passphrase with Argon2id where PRF is not available (D-18).
- A **recovery key pair** is generated offline at a sealed ceremony; the private key is printed and held by the independent trustee (D-17). Its public key is added to every record.
- Each report or case has its own random content key (AES-256-GCM), wrapped for each key holder plus the recovery key.

```sql
-- SG_DB
CREATE TABLE sg_key_holders (
  id TEXT PRIMARY KEY, person_id TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('lead','deputy','recovery')),
  enc_public_key BLOB NOT NULL, sign_public_key BLOB NOT NULL,
  wrapped_private BLOB,                 -- null for recovery (held offline)
  wrap_method TEXT CHECK (wrap_method IN ('prf','passphrase')),
  added_at INTEGER NOT NULL, added_by_signature BLOB NOT NULL,   -- signed by an existing holder (or the ceremony)
  removed_at INTEGER
) STRICT;

CREATE TABLE sg_reports (               -- from the concern form, safeguarding@ and hand-overs
  id TEXT PRIMARY KEY, received_at INTEGER NOT NULL,
  route TEXT NOT NULL CHECK (route IN ('web_form','email','hand_over','portal','in_person')),
  ciphertext BLOB NOT NULL, iv BLOB NOT NULL,
  triaged INTEGER NOT NULL DEFAULT 0, case_id TEXT
) STRICT;

CREATE TABLE sg_cases (
  id TEXT PRIMARY KEY, opened_at INTEGER NOT NULL, status TEXT NOT NULL CHECK (status IN ('open','referred','monitoring','closed')),
  category_code TEXT,                   -- coarse code for anonymised counts only
  closed_at INTEGER, retain_until INTEGER   -- set by the lead from area 2's rule (young person 25 or 10 years, P3 draft)
) STRICT;

CREATE TABLE sg_entries (               -- notes, decisions, referrals; append-only
  id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES sg_cases(id),
  at INTEGER NOT NULL, author_holder_id TEXT NOT NULL,
  ciphertext BLOB NOT NULL, iv BLOB NOT NULL, signature BLOB NOT NULL
) STRICT;

CREATE TABLE sg_key_wraps (             -- one row per (record, holder)
  record_id TEXT NOT NULL, holder_id TEXT NOT NULL, wrapped_key BLOB NOT NULL, PRIMARY KEY (record_id, holder_id)
) STRICT;

CREATE TABLE sg_counts (                -- what the board sees
  period TEXT NOT NULL, category_code TEXT NOT NULL, opened INTEGER, referred INTEGER, closed INTEGER,
  PRIMARY KEY (period, category_code)
) STRICT;

CREATE TABLE sg_access_log (            -- separate from the main audit log; visible to lead, deputy, independent trustee
  id TEXT PRIMARY KEY, at INTEGER, actor_id TEXT, action TEXT, record_id TEXT, prev_hash TEXT, hash TEXT
) STRICT;
```

### Public concern form

```mermaid
sequenceDiagram
  participant B as Browser (public)
  participant W as Worker
  participant SG as SG_DB
  B->>W: GET /report-a-concern
  W-->>B: page + current holder public keys (signed list, pinned key-list hash in the page)
  B->>B: generate content key, encrypt answers, wrap key for each holder + recovery
  B->>W: POST /api/concerns {ciphertext, iv, wraps, turnstileToken}
  W->>SG: insert sg_reports + sg_key_wraps (server never sees plaintext)
  W->>W: outbox: notify lead and deputy "a new report has arrived" (no content)
  W-->>B: "Thank you" + what happens next (no copy emailed)
```

- Works only with JavaScript (encryption needs it). A no-JavaScript visitor sees the other routes (in person, the concern email address once encrypted, emergency numbers).
- The page that ships the encryption code is served with a strict CSP and Subresource Integrity on its own bundle; a change to that bundle needs a safeguarding-labelled review (section 14).

### Case work (lead and deputy)

- `/safeguarding` behind `safeguarding.read`, a fresh passkey check and the PRF unlock (platform passkeys, RP ID `kinmeet.org.uk`). Decrypted content lives only in page memory; closing the tab drops it.
- Triage a report into a case; add entries (notes, decisions, referrals to LADO, police or children's services with dates); set the category code; close with a retention date.
- Adding a deputy or replacing a lead: an existing holder re-wraps every content key for the new holder (in the browser), signs the holder row. Removing a holder deletes their wraps and rotates nothing else (old content keys were never seen by the server).

### Board and independent trustee

- Board: `sg_counts` per quarter and the yearly published anonymised summary (founder decision on SG-01).
- Independent trustee (SG7): sees the access log and counts, and reviews serious cases with the lead in person; holds the recovery key for use only under the P7 continuity procedure.

## 9.6 Retention

Interim store: no automatic deletion (decided). M2c: retention set per case by the lead from area 2's rule; the retention job lists cases past `retain_until` for the lead to confirm destruction (never automatic, because legal holds and LADO processes vary). P3 (draft) proposes until the young person is 25 or 10 years.

## 9.7 What area 2 still needs to answer for the platform

Listed in [20](20-open-decisions.md): D-07 (safeguarding@ before M2c), D-17 (recovery key holder), D-18 (passphrase fallback), D-23 (group contacts not told of concerns: recommended no), category codes for counts, and the lead's template reply to senders (SG-03 open question).
