import { env } from 'cloudflare:test'
import { dataKeyringFrom } from '../../../../../server/crypto/envelope'
import { invitePerson, recordSignIn } from '../../../../../server/identity/people'
import { registerClient } from '../../../../../server/identity/provider/clients'
import { identityDb, type IdentityStore } from '../../../../../server/identity/store'
import { pkceChallenge, sha256Hex } from '../../../../../server/utils/auth/crypto'

// ADR-0016, #233. Made-up people, addresses, clients and keys only.
export const NOW = 1_800_000_000
export const HOUR = 60 * 60
export const DAY = 24 * HOUR
export const ACTOR = 'mail:test-secretary'
export const ISSUER = 'https://provider.example.org'
export const REDIRECT = 'https://client.example.org/auth/callback'
export const VERIFIER = 'test-verifier-0123456789-abcdefghijklmnopqrstuvwxyz'

export function makeKey(version = 1): string {
  const raw = crypto.getRandomValues(new Uint8Array(32))
  return `v${version}.${btoa(String.fromCharCode(...raw))}`
}

export async function makeStore(): Promise<IdentityStore> {
  const ring = await dataKeyringFrom(makeKey(), undefined)
  if (!ring) throw new Error('test key refused')
  return {
    db: identityDb(env.DB),
    ring,
    blindIndexKey: 'test-blind-index-key-0123456789abcdef',
  }
}

/** Empties every table the provider tests write to. */
export async function emptyTables(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM oidc_refresh_tokens'),
    env.DB.prepare('DELETE FROM oidc_authorization_codes'),
    env.DB.prepare('DELETE FROM oidc_clients'),
    env.DB.prepare('DELETE FROM oidc_signing_keys'),
    env.DB.prepare('DELETE FROM sessions'),
    env.DB.prepare('DELETE FROM role_assignments'),
    env.DB.prepare('DELETE FROM group_members'),
    env.DB.prepare('DELETE FROM group_subgroups'),
    env.DB.prepare('DELETE FROM groups'),
    env.DB.prepare('DELETE FROM people'),
  ])
}

/** The made-up Kinmeet mail subject of a fixture person, by mailbox. */
export function subjectOf(mailbox = 'test.organiser'): string {
  return `mail:test-sub-${mailbox}`
}

/**
 * An active managed account, as after a first sign-in. Its `oidc_sub` is
 * made up from the mailbox, so `addSession({ mailbox })` is its session.
 */
export async function activePerson(
  store: IdentityStore,
  mailbox = 'test.organiser',
  callName = 'Test Organiser',
): Promise<string> {
  const id = await invitePerson(
    store,
    {
      kind: 'managed',
      callName,
      mailbox,
      domain: 'example.org',
      oidcSub: subjectOf(mailbox).slice('mail:'.length),
    },
    ACTOR,
    NOW - DAY,
  )
  await recordSignIn(store, id, NOW - HOUR)
  return id
}

let sessionCount = 0

/**
 * A platform session row (made-up values), returning its `id_hash`. It is
 * the session of the fixture person with `mailbox` (`test.organiser` unless set).
 */
export async function addSession(
  options: { expiresAt?: number; authTime?: number; amr?: string[]; mailbox?: string } = {},
): Promise<string> {
  const idHash = await sha256Hex(`test-session-${++sessionCount}-${crypto.randomUUID()}`)
  const createdAt = NOW - HOUR
  await env.DB.prepare(
    `INSERT INTO sessions (id_hash, subject, address, display_name, roles, amr, auth_time,
       reasserted_at, refresh_ciphertext, checked_at, created_at, expires_at)
     VALUES (?, ?, 'test.organiser@example.org', 'Test Organiser', '[]', ?, ?,
       NULL, 'v1.test', ?, ?, ?)`,
  )
    .bind(
      idHash,
      subjectOf(options.mailbox),
      JSON.stringify(options.amr ?? ['hwk']),
      options.authTime ?? NOW - HOUR,
      createdAt,
      createdAt,
      options.expiresAt ?? NOW + 11 * HOUR,
    )
    .run()
  return idHash
}

export async function addClient(store: IdentityStore, confidential = false) {
  const registered = await registerClient(
    store,
    { name: 'Sample Client', redirectUris: [REDIRECT], confidential },
    ACTOR,
    NOW - DAY,
  )
  return registered
}

export function challenge(verifier = VERIFIER): Promise<string> {
  return pkceChallenge(verifier)
}

export async function count(table: string): Promise<number> {
  // Table names come from the tests themselves, never from input.
  const row = await env.DB.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>()
  return row?.n ?? 0
}
