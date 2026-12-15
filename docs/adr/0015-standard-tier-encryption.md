# ADR-0015: Standard-tier encryption at rest, with envelope keys in the Worker

- **Status:** Proposed
- **Date:** 15 December 2026
- **Author:** Ade Bankole (Backend Engineer)
- **Reviewers:** Nadia Haddad (Security Reviewer), Ezra Quinn (Privacy and Safeguarding Reviewer), Theo Marsh (Tech Lead)
- **Related:** issue #223, #224; plan 22 (encryption by default), 14.4; decisions D-43, D-44, D-48; ADR-0011; the interim safeguarding store (#36, #95)

## Context

The founder's direction (15 December 2026) is that strong encryption is the norm for all personal data, with a balance: browser-side ("sealed") encryption only where the readership must be enforced against the server, which is safeguarding and the password vault. Everything else is the **standard tier** (plan 22.1): encrypted in the Worker, so the platform can still validate, search, send, export, answer rights requests and delete on time.

Today form answers (`forms_answers.value`), reply addresses (`forms_responses.address`) and move reasons (`forms_moves.reason`) are stored in clear (plan 22.6, M0 audit). D-43 says the standard tier must be in place before any public form opens on live.

`server/safeguarding/crypto.ts` already does AES-256-GCM in the Worker with one key for one table. The standard tier needs the same care across many tables and columns, and a key rotation that does not mean decrypting with the master key itself.

## Decision

Add `server/crypto/envelope.ts`, used by every module that stores personal data in the standard tier:

- **Envelope keys.** Each value gets a random 256-bit data key and a random 96-bit IV. The value is encrypted with AES-256-GCM (128-bit tag). The data key is wrapped with AES-KW (RFC 3394) by a versioned **master key**, the Worker secret `DATA_KEY` (`DATA_KEY_PREVIOUS` during a rotation). Master keys are non-extractable and can only wrap and unwrap (D-44).
- **Additional data** binds `kinmeet:` followed by the JSON array `[table, row id, column, key version]` (JSON, so no part can run into the next), so a sealed value cannot be copied to another row or column, or relabelled with another key, without failing to open.
- **Stored as text**, so it fits the TEXT columns it replaces: `e1.v<key version>.<wrapped key>.<iv>.<ciphertext>`, unpadded base64url. `e1` names the format.
- **Rotation:** add `DATA_KEY` v2 with v1 as `DATA_KEY_PREVIOUS`; new values use v2; the daily job rotates what is left (`rotate`, which only takes values it can open); then v1 is removed. Plan 22.5 says rotation re-wraps the data keys. This goes further: because the key version is bound into the additional data, rotating re-encrypts the value under a fresh data key too. That costs nothing that matters at Kinmeet's size, and it means a value relabelled with another version can never open.
- **Data stored in clear before this tier** is sealed by a job that knows it is in clear (the migration marks it), never by guessing from its shape. A value with the sealed shape that does not open is an error, not clear text.
- **Blind indexes** (plan 22.4): `server/crypto/blind-index.ts` gives a keyed HMAC-SHA-256 per purpose, with its own secret `BLIND_INDEX_KEY`, for values that must still be looked up (a respondent's address for rights requests; a person's sign-in address in the identity work). Purposes are a fixed list in the code. An index is pseudonymised personal data: anyone with the key can test a guess, and anyone who can read the table can see that two rows with the same index belong to the same person, across forms. So an index is deleted with its row and never exported or logged. Addresses are normalised (NFC, trimmed, lower case) before indexing. The key has no version: rotating it is one job that opens every sealed value with an index and writes its new index.
- **Which data.** Every **answer** is sealed, whatever its question's data class. Sealing `public` answers too costs nothing, removes any dependence on authors choosing the right class (M0 audit FE-02), and fails closed. The data class still decides retention and access. Also sealed: the reply address (with a blind index), a move's reason, and in the review queue the reviewer's comment and community name. Ids, times, stages, form and version, purpose and `delete_after` stay in clear (plan 22.4). Review votes and scores stay in clear so they can be counted; they are linked to a response only by its id.
- **Missing key fails closed.** Without `DATA_KEY` the routes that store or read sealed data answer `503` and store nothing, as the safeguarding routes do without their key. The keyring also refuses a `DATA_KEY_PREVIOUS` with the same bytes as `DATA_KEY`. It cannot compare against the safeguarding key, because only `server/safeguarding/` may read that secret (the safeguarding data rule and its test); generating the two separately is a set-up step in `docs/environments.md`.

The forms tables change in a separate pull request (#224), after the review queue (#196) merges.

## Options considered

| Option                                                         | For                                                                                                                                | Against                                                                                                                                                        |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Envelope keys, AES-KW-wrapped per value (chosen)**           | What plan 22.5 and D-44 set out. A master key never touches data directly; rotation is a known pattern; one module for every table | Each value carries 40 bytes of wrapped key                                                                                                                     |
| One AES-GCM key for everything, as the safeguarding store does | Simplest                                                                                                                           | Every value is encrypted directly under the master key; more values under one key, and no room to move to per-record keys later without a second format        |
| D1 or storage-level encryption only                            | No code                                                                                                                            | Cloudflare already encrypts storage. It does not protect a leaked export, a Time Travel copy, or someone with database access but no Worker secret (plan 22.3) |
| Encrypt only the classes above `internal`                      | Fewer sealed values                                                                                                                | Depends on authors setting the class right, which the audit (FE-02) found is not enforced                                                                      |
| A library (for example a JOSE or "sealed box" package)         | Less of our own code                                                                                                               | Web Crypto has every primitive needed; a library adds a dependency to review for no gain (plan 22.7)                                                           |

## Consequences

- No SQL search inside sealed columns. Lookups use blind indexes; anything else is decrypted in the Worker after a permission check, which is fine at Kinmeet's size.
- Exports, the response view and the safeguarding hand-over decrypt in the Worker, so they need `DATA_KEY`. **An export is where sealed data leaves the standard tier**: the file on the reader's device is in clear, which is why exports need a fresh passkey and are audited. Code on live can still decrypt (plan 22.3): reviews and the protected `live` branch remain the control.
- A sealed value is about 1.4 times its plain length plus about 110 characters, so stored answers keep their 65,536-character limit on the plain text and the column limit grows.
- The founder sets `DATA_KEY` and `BLIND_INDEX_KEY` on live, and keeps offline copies in the sealed record (plan 18.4). Losing `DATA_KEY` loses every sealed value. Staging and Previews use their own made-up keys. Agents never see the live keys.
- A rotation runbook (`docs/runbooks/rotate-data-key.md`) comes with #224, when the re-sealing job exists.
- `safeguarding_items` keeps its own key until it moves to the sealed tier at M2c (plan 22.6).

## Sources

- Web Crypto API: AES-GCM, AES-KW, `wrapKey` and `unwrapKey` in the Workers runtime, https://developers.cloudflare.com/workers/runtime-apis/web-crypto/ (checked 15 December 2026).
- RFC 3394, AES Key Wrap Algorithm, section 4.6 test vector (used in the unit tests).
- NIST SP 800-38D, GCM: random 96-bit IVs with a fresh key per value keep well inside the limits.
