# 12 Password vault

[Back to the index](00-index.md)

Implements S7: Kinmeet's own password manager, inspired by Bitwarden's published security model (no code copied), for the shared accounts a charity holds (bank, domain registrar, Cloudflare, Discord, insurer, ICO). M2c, and holds nothing real until the outside security review has passed.

## 12.1 Model

```mermaid
flowchart TD
  P[Passkey PRF or master passphrase] -->|HKDF or Argon2id| UK[User key]
  UK -->|unwraps| PK[User X25519 private key]
  PK -->|unwraps| CK[Collection key]
  CK -->|AES-256-GCM| IT[Items: logins, notes, recovery codes]
  RK[Recovery key, offline] -.->|emergency access| CK
```

- Every item is encrypted in the browser with its collection key. The server stores ciphertext only (VAULT_DB).
- Collections: "Board", "Treasurer", "Safeguarding" (lead and deputy), "Tech". Membership is granted by an existing member re-wrapping the collection key for the new member's public key.
- Root credentials (Cloudflare account owner, registrar, bank) also exist in the sealed offline record (P7), so losing the vault never locks Kinmeet out.

## 12.2 Tables (VAULT_DB)

```sql
CREATE TABLE vault_accounts (person_id TEXT PRIMARY KEY, public_key BLOB, wrapped_private BLOB, wrap_method TEXT, kdf_params TEXT, created_at INTEGER) STRICT;
CREATE TABLE vault_collections (id TEXT PRIMARY KEY, name_ciphertext BLOB, created_at INTEGER) STRICT;
CREATE TABLE vault_members (collection_id TEXT, person_id TEXT, wrapped_collection_key BLOB, can_edit INTEGER, PRIMARY KEY (collection_id, person_id)) STRICT;
CREATE TABLE vault_items (id TEXT PRIMARY KEY, collection_id TEXT, ciphertext BLOB, iv BLOB, revision INTEGER, updated_at INTEGER, updated_by TEXT) STRICT;
CREATE TABLE vault_emergency (id TEXT PRIMARY KEY, grantor_id TEXT, grantee_id TEXT, wait_days INTEGER DEFAULT 7,
  requested_at INTEGER, approved_at INTEGER, refused_at INTEGER, wrapped_key_for_grantee BLOB) STRICT;
```

## 12.3 Behaviour

- Unlock with a passkey that supports PRF; passphrase fallback with Argon2id (memory 64 MiB, 3 passes) per D-18.
- Auto-lock after 10 minutes idle and on tab close. Clipboard cleared after 30 seconds.
- Emergency access: a grantee requests access; if the grantor does not refuse within 7 days, access is given (Bitwarden-style). Every step is audited and emailed to both.
- Leaving: the person's memberships are removed and every collection they could read is **rotated** (new key, items re-encrypted by a remaining member) and the passwords inside are changed by a checklist.
- Item history: last 5 revisions kept (encrypted).
- No browser extension and no autofill in the first version; copy and reveal only.

## 12.4 Tests and review

Crypto unit tests with known-answer vectors; end-to-end tests that the server never receives plaintext (a test Worker asserts no request body contains the test secret); outside security review before any real secret is stored.
