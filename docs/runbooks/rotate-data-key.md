# Rotate the standard-tier data key

- **Who may do this:** the founder, or another Cloudflare account admin under P7. Never an agent: no agent is ever asked to handle this key.
- **Access needed:** Cloudflare account admin for the Kinmeet account, and the offline copy of the current `DATA_KEY`.
- **Time needed:** about 20 minutes, then the daily job finishes the work over the following days.
- **Last tested:** not yet. Test it on staging, with made-up data, before relying on it.

## When to use this

- The live `DATA_KEY` may have been seen by anyone else, or its offline copy may have been lost or exposed.
- Someone who held the offline copy leaves their role.

**What rotation does not do:** values sealed under the old key can still be read by anyone holding the old key **and** a copy of the old data, such as D1 Time Travel or a backup. If the old key was exposed, treat it as an incident and tell the Security Reviewer.

## Before you start

- Find the offline copy of the current key. Its first part, before the dot, is its version, for example `v1`. Pick the next, for example `v2`. Versions only go up.
- Do it on the staging Preview first, then on live. There is no `staging` Worker: never pass `--env staging`, which makes Wrangler create a stray Worker. Every command passes `--env live --config wrangler.jsonc` and differs only in its start:
  - live: `bunx wrangler secret put NAME --env live --config wrangler.jsonc`;
  - the staging Preview: `bunx wrangler preview secret put NAME --name main --env live --config wrangler.jsonc`;
  - new Previews: `bunx wrangler preview base-config secret put NAME --env live --config wrangler.jsonc`.
- The steps below show live. For the staging Preview, use its start instead.
- Keep every key value off the screen and out of shell history, as in the [safeguarding key runbook](rotate-safeguarding-key.md).

## Steps

> **Blocked at step 6 until #348.** `DATA_KEY` also seals people's call names and sign-in addresses and the sign-in provider's private signing key. The daily job moves only form data to the new key, so removing the previous key would make the identity data unreadable and break sign-in. Steps 1 to 5 are safe; stop there, keep `DATA_KEY_PREVIOUS` set, and do not destroy its offline copy (Nadia, #269).

1. **Keep the current key readable.** Set it as the previous key, pasting it at Wrangler's hidden prompt from the password manager:
   `bunx wrangler secret put DATA_KEY_PREVIOUS --env live --config wrangler.jsonc`
2. **Make the new key** into a shell variable so it is never shown:
   `key="$(printf 'v2.%s' "$(openssl rand -base64 32)")"`
3. **Save the offline copy first,** in the password manager with MFA (from the clipboard, then clear it).
4. **Set the new key:** `printf '%s' "$key" | bunx wrangler secret put DATA_KEY --env live --config wrangler.jsonc`, then `unset key`.
5. **Wait for the daily job** (03:17 UTC). Each run moves up to 500 values of each kind to the new key and logs `{"code":"reseal_done","sealed":{...}}`. Repeat daily until a run's counts are all 0.
6. **Blocked until #348.** **Remove the old key** only then, and only once identity data has moved too: `bunx wrangler secret delete DATA_KEY_PREVIOUS --env live --config wrangler.jsonc`. Keep its offline copy until D1 Time Travel and every backup taken before step 4 have expired, then destroy it.

## Check it worked

- The response screens still open responses, old and new.
- Signing in with a passkey still works, and an app that signs in through the platform still accepts its tokens: people's names and the provider's signing key are sealed with the same key and stay under the previous key until #348 (Nadia, #269).
- The last job run logged `reseal_done` with all counts 0, and no `reseal_values_unopened`.

## If something goes wrong / how to undo

- **Roll forward, never back.** Once a value is sealed with the new key, setting the old key back as `DATA_KEY` makes it unreadable. If the new key is lost before step 6, restore it from its offline copy.
- Responses answer `503`: `DATA_KEY` or `BLIND_INDEX_KEY` is missing or malformed, or `DATA_KEY_PREVIOUS` is not older than `DATA_KEY` or has the same bytes.
- The job logs `reseal_values_unopened`: some values would not open with either key. They are left as they are. Do not remove the previous key; ask the Security Reviewer to look.

## Rotating `BLIND_INDEX_KEY`

The blind-index key has no version (ADR-0015). Rotating it is a short job, not this runbook: open every sealed address and write its new index. **While that runs, lookups by address (rights requests) can miss rows not yet re-indexed**, so run it when no rights request is open, and check a request again once it has finished. Ask the Security Reviewer before doing it; it needs a task that is not built yet.
