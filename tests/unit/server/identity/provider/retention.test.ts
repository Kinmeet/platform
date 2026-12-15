import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { findClient } from '../../../../../server/identity/provider/clients'
import {
  createAuthorizationCode,
  exchangeAuthorizationCode,
} from '../../../../../server/identity/provider/service'
import type { IdentityStore } from '../../../../../server/identity/store'
import type { OidcClient } from '../../../../../server/db/schema/oidc'
import { deleteExpiredRows } from '../../../../../server/utils/db/deletion'
import {
  activePerson,
  addClient,
  addSession,
  challenge,
  count,
  emptyTables,
  HOUR,
  ISSUER,
  makeStore,
  NOW,
  REDIRECT,
  VERIFIER,
} from './fixtures'

// ADR-0016 retention: codes 60 seconds; refresh tokens no longer than their
// session; both purged by the daily deletion job.
let store: IdentityStore
let client: OidcClient

beforeEach(async () => {
  store = await makeStore()
  await emptyTables()
  client = (await findClient(store, (await addClient(store)).clientId))!
})

async function code(personId: string, sessionId: string, now = NOW): Promise<string> {
  const result = await createAuthorizationCode(
    store,
    {
      client,
      personId,
      sessionId,
      redirectUri: REDIRECT,
      codeChallenge: await challenge(),
      scope: 'openid',
      nonce: null,
    },
    now,
  )
  if (!result.ok) throw new Error(result.reason)
  return result.code
}

async function tokens(personId: string, sessionId: string, now = NOW): Promise<void> {
  const result = await exchangeAuthorizationCode(
    store,
    {
      issuer: ISSUER,
      client,
      code: await code(personId, sessionId, now),
      redirectUri: REDIRECT,
      codeVerifier: VERIFIER,
    },
    now + 1,
  )
  if ('error' in result) throw new Error(result.error)
}

describe('provider retention (deletion job)', () => {
  it('deletes codes once their 60 seconds pass, used or not, and leaves newer ones', async () => {
    const person = await activePerson(store)
    const session = await addSession({ expiresAt: NOW + 12 * HOUR })
    await code(person, session, NOW) // unused
    await tokens(person, session, NOW) // a used code, and a refresh token
    await code(person, session, NOW + 30) // still live at NOW + 60
    expect(await count('oidc_authorization_codes')).toBe(3)

    const counts = await deleteExpiredRows(env.DB, NOW + 59)
    expect(counts.oidc_authorization_codes).toBe(0)
    const later = await deleteExpiredRows(env.DB, NOW + 60)
    expect(later.oidc_authorization_codes).toBe(2)
    expect(later.oidc_refresh_tokens).toBe(0)
    expect(await count('oidc_authorization_codes')).toBe(1)
    expect((await deleteExpiredRows(env.DB, NOW + 90)).oidc_authorization_codes).toBe(1)
  })

  it('deletes refresh tokens when their session ends, and counts sessions as sessions only', async () => {
    const person = await activePerson(store)
    const short = await addSession({ expiresAt: NOW + HOUR })
    const long = await addSession({ expiresAt: NOW + 12 * HOUR })
    await tokens(person, short)
    await tokens(person, long)
    expect(await count('oidc_refresh_tokens')).toBe(2)

    expect((await deleteExpiredRows(env.DB, NOW + HOUR - 1)).oidc_refresh_tokens).toBe(0)
    const atEnd = await deleteExpiredRows(env.DB, NOW + HOUR)
    expect(atEnd).toMatchObject({ oidc_refresh_tokens: 1, sessions: 1 })
    const last = await deleteExpiredRows(env.DB, NOW + 12 * HOUR)
    expect(last).toMatchObject({ oidc_refresh_tokens: 1, sessions: 1 })
    expect(await count('oidc_refresh_tokens')).toBe(0)
  })

  it('deletes a person’s tokens with them, and counts people as people only', async () => {
    const person = await activePerson(store)
    const session = await addSession({ expiresAt: NOW + 12 * HOUR })
    await tokens(person, session)
    // Closed with its date brought forward, so it falls due while the session and token still run.
    // Set directly: closePerson would end the session (#232), and its token with it, at once.
    await env.DB.prepare(
      "UPDATE people SET status = 'closed', closed_at = ?, delete_after = ? WHERE id = ?",
    )
      .bind(NOW + 2, NOW + 2 * HOUR, person)
      .run()

    const counts = await deleteExpiredRows(env.DB, NOW + 2 * HOUR)
    expect(counts).toMatchObject({ people: 1, oidc_refresh_tokens: 1, sessions: 0 })
    expect(await count('oidc_refresh_tokens')).toBe(0)
    expect(await count('sessions')).toBe(1)
  })
})
