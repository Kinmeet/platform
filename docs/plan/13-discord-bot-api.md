# 13 Discord bot API

[Back to the index](00-index.md)

The bot is the founder's own Rust project; the team does not touch it (25 Oct). This section defines only the platform's side of the contract, from the bot API requirements artifact. Built in M2a, tested on staging with a test bot.

## 13.1 What it is for

- Link a Discord account to a platform account (adults in roles only).
- Keep Discord roles in step with platform roles (organiser of Leeds gets the Leeds organiser role).
- Announce meets in group channels when published, changed or cancelled.
- Tell the bot when a group is approved.

Not for: ages (SG2: Discord's own 13+ minimum, no ages sent), message content, moderation actions (D-20 keeps the mod log in Discord).

## 13.2 Linking

```mermaid
sequenceDiagram
  participant P as Person (signed in)
  participant W as Platform
  participant KV
  participant D as Bot
  P->>W: Portal: "Link Discord" (step-up)
  W->>KV: put linkcode:<8 chars, no 0/O/1/I> = person_id (TTL 10 min, single use)
  W-->>P: code shown
  P->>D: /link CODE (in Discord, ephemeral)
  D->>W: POST /api/bot/v1/links {code, discordUserId} (signed)
  W->>KV: get + delete code
  W->>W: insert discord_links, outbox member.roles_changed
  W-->>D: 200 {roles: [...]}
```

```sql
CREATE TABLE discord_links (person_id TEXT PRIMARY KEY REFERENCES people(id), discord_user_id TEXT NOT NULL UNIQUE, linked_at INTEGER NOT NULL) STRICT;
-- deleted when the person leaves all roles (P3: "Discord links removed on leaving")
```

## 13.3 Endpoints (bot calls platform)

| Method and path                                 | Purpose                                      |
| ----------------------------------------------- | -------------------------------------------- |
| `POST /api/bot/v1/links`                        | Complete a link with a code                  |
| `DELETE /api/bot/v1/links/{discordUserId}`      | Person unlinked in Discord                   |
| `GET /api/bot/v1/members/{discordUserId}/roles` | Current role keys and group slugs            |
| `GET /api/bot/v1/groups`                        | Approved groups with channel ids             |
| `GET /api/bot/v1/meets?since=<epoch>`           | Published meets changed since (for catch-up) |

## 13.4 Events (platform calls bot)

`member.roles_changed`, `member.unlinked`, `meet.published`, `meet.updated`, `meet.cancelled`, `group.approved`. Delivered from the outbox to `BOT_EVENTS_URL` (one URL, D-20), retried with back-off for 24 hours, then marked failed and shown on the admin health screen. The bot can always catch up with the GET endpoints.

## 13.5 Signing

Both directions use the same scheme.

```ts
// shared/bot/sign.ts (pseudocode)
// Headers: X-Kinmeet-Key-Id, X-Kinmeet-Timestamp, X-Kinmeet-Signature
const base = [method, path + query, timestamp, sha256hex(body)].join('\n')
const sig = base64url(hmacSha256(secretFor(keyId), base))

function verify(req) {
  if (Math.abs(now() - ts) > 300) return deny('stale') // 5-minute window
  if (!['k1', 'k2'].includes(keyId)) return deny('key') // two key ids for rotation
  if (!timingSafeEqual(sig, expected)) return deny('signature')
  if (await kvSeen(`botnonce:${sig}`)) return deny('replay') // TTL 300s
}
```

- Secrets `BOT_KEY_K1`, `BOT_KEY_K2` are Worker secrets; rotation: add k2, switch bot, remove k1.
- `BOT_RATE_LIMITER` per key id. Responses contain role keys and slugs, never emails or call names.

## 13.6 Open (D-20)

Age bands self-chosen in Discord only (recommended), moderation log stays in Discord, bot hosting is the founder's, one events URL.
