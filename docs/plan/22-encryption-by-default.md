# 22 Encryption by default (post-quantum)

[Back to the index](00-index.md)

**Founder's direction, 15 December 2026:** all email and other data are encrypted with post-quantum protection, and strong protection is the norm. Later the same day: "we might have gone a little far ... we need to strike the right balance." This section is that balance. It replaces the three "encryption levels" that [14.4](14-security.md#144-encryption-levels) used to have.

## 22.1 Two tiers

| Tier                                             | Covers                                                                                                                                                  | How                                                                                                                                                                                                                                           | Who can read it                                                                                 | What still works                                                                                    |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| **Standard (the default for all personal data)** | Form answers, mail bodies and attachments, notes, people records, volunteer and trustee records, consents, incidents, money descriptions, audit details | **Envelope encryption in the Worker**: each record gets a random AES-256-GCM data key, wrapped with a versioned master key held as a Worker secret. AAD binds table, id, column and key version. Attachments in R2 are encrypted the same way | The platform, for people whose role permits it                                                  | Everything: server-side validation, search, sending, reminders, exports, rights requests, retention |
| **Sealed (readers only)**                        | Safeguarding records and concern reports, the password vault. Nothing else unless a later decision adds it                                              | Encrypted in the browser to the readers' key pairs with a hybrid post-quantum key exchange (X25519 + ML-KEM-768); entries signed (Ed25519 + ML-DSA-65)                                                                                        | Only the named readers (lead and deputy; vault collection members) and the offline recovery key | Reading and writing in the browser only. No server search                                           |

**Why the tiers stay separate.** The founder ruled that safeguarding is not a special case for _protection_: every piece of personal data gets strong encryption. Safeguarding and the vault differ only in _who_ can read them. That narrower readership is already decided (SG6, S7), and only browser encryption can enforce it against the server and the developer. Applying browser encryption to everything would break search, server-side checks, sending and reminders, and lost keys would mean lost data. That's the cost the founder said went too far.

## 22.2 Why this is post-quantum

- **Standard tier** is symmetric only (AES-256-GCM, keys never leave Cloudflare's secret store). Quantum computers don't break AES-256 in practice: the best known attack halves its strength to about 128 bits, which is still out of reach. There's no public-key step for a quantum computer to attack.
- **Sealed tier and backups** use a public-key step, so they use hybrid key exchange (X25519 + ML-KEM-768). They stay safe if either algorithm holds.
- **In transit**, our zones use Cloudflare's hybrid post-quantum TLS key agreement where the browser supports it. Check and record this at the next milestone review.
- **Backups** are wrapped with a hybrid post-quantum backup key held offline ([18](18-operations-and-continuity.md)), because backups are the data most likely to be "harvested now, decrypted later".

## 22.3 What the standard tier protects against, and what it doesn't

| Protects against                                               | Doesn't protect against                                                                                                             |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| A leaked D1 export, Time Travel copy, backup or R2 object      | Code running on live, which can decrypt (as with `safeguarding_items` today; controlled by reviews and the protected `live` branch) |
| Agents or developers with database access but no Worker secret | Someone with the role and permission in the app (that's what permissions and the audit log are for)                                 |
| Cloudflare staff or processes reading storage                  | A compromised Kinmeet admin account (fresh passkey checks and suspension limit this)                                                |

## 22.4 What stays in the clear

Ids, times, purpose, `delete_after`, status or stage, form id and version, and public data (published pages, meets, group names). Email addresses used for lookups get an HMAC blind index beside the encrypted value, so suppression, duplicate checks and rights requests work without decrypting every row.

## 22.5 Keys

```ts
// server/crypto/envelope.ts (pseudocode)
// DATA_KEY_V1 (and later V2) are Worker secrets: 32 random bytes, base64, "v1." prefix
async function seal(table, id, column, plaintext) {
  const dk = randomBytes(32)
  const ct = await aesGcm(dk, plaintext, aad(table, id, column))
  const wrapped = await aesKw(masterKey(current), dk) // key wrap with the current master key
  return { v: current, wrapped, ct }
}
// Rotation: add DATA_KEY_V2, new rows use v2, a background job re-wraps data keys from v1 to v2, then v1 is removed.
```

- Master keys are set by the founder on live, with an offline copy in the sealed record (18.4). Staging uses made-up keys.
- `safeguarding_items` already follows this pattern with its own key. It moves into the sealed tier at M2c, as planned in [09.4](09-safeguarding.md#94-the-interim-store-until-m2c).
- Sealed tier keys: as in [09.5](09-safeguarding.md#95-m2c-records-encrypted-in-the-browser) and [12](12-password-vault.md), with ML-KEM added to the key wrapping. Unlock uses the platform's own passkeys (RP ID `kinmeet.org.uk`, PRF) or a passphrase. Kinmeet mail's passkeys (RP ID `mail.kinmeet.org.uk`, checked 15 Dec) can't be used for this.

## 22.6 Exceptions until migration

| Exception                                                                                                     | Until                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `safeguarding_items` (standard tier with its own key, readable by live code)                                  | Moves into the sealed tier at M2c                                                                                                 |
| Kinmeet mail bridge: mailboxes in plain text in its own D1 and R2, including `safeguarding@` (a locked inbox) | Each inbox moves into the platform ([08.5](08-mail-platform.md#85-migration-chunks)), `safeguarding@` first, into the sealed tier |
| Form answers in plain text in `forms_answers` today                                                           | Standard tier lands (D-43)                                                                                                        |

## 22.7 Libraries and review

Standard tier: WebCrypto only (AES-GCM, AES-KW, HMAC). Sealed tier: WebCrypto plus one pinned, reviewed library for ML-KEM-768 and ML-DSA-65, running in the browser (D-19). Known-answer tests in CI. The outside review (14.9) covers both tiers before the sealed tier holds real data.
