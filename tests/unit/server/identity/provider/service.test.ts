import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { createGroup } from '../../../../../server/identity/groups'
import { closePerson, invitePerson, suspendPerson } from '../../../../../server/identity/people'
import { findClient, setClientDisabled } from '../../../../../server/identity/provider/clients'
import { discoveryDocument } from '../../../../../server/identity/provider/discovery'
import { signJwt, verifyJwt } from '../../../../../server/identity/provider/jwt'
import { currentSigningKey, verificationKey } from '../../../../../server/identity/provider/keys'
import {
  authorisationResponseUrl,
  checkAuthorisationRequest,
  CODE_TTL_SECONDS,
  createAuthorizationCode,
  exchangeAuthorizationCode,
  normaliseScope,
  refreshTokens,
  revokeAllForPerson,
  revokeRefreshToken,
  signInDecision,
  userInfo,
  verifyAccessToken,
  type TokenError,
  type TokenSet,
} from '../../../../../server/identity/provider/service'
import { endRole, grantRoleToPerson } from '../../../../../server/identity/roles'
import type { IdentityStore } from '../../../../../server/identity/store'
import type { OidcClient } from '../../../../../server/db/schema/oidc'
import {
  ACTOR,
  activePerson,
  addClient,
  addSession,
  challenge,
  count,
  DAY,
  emptyTables,
  HOUR,
  ISSUER,
  makeStore,
  NOW,
  REDIRECT,
  subjectOf,
  VERIFIER,
} from './fixtures'

let store: IdentityStore
let client: OidcClient
let person: string
let session: string

beforeEach(async () => {
  store = await makeStore()
  await emptyTables()
  const { clientId } = await addClient(store)
  client = (await findClient(store, clientId))!
  person = await activePerson(store)
  session = await addSession()
})

async function issueCode(
  overrides: Partial<{
    personId: string
    sessionId: string
    nonce: string | null
    scope: string
  }> = {},
  now = NOW,
): Promise<string> {
  const result = await createAuthorizationCode(
    store,
    {
      client,
      personId: overrides.personId ?? person,
      sessionId: overrides.sessionId ?? session,
      redirectUri: REDIRECT,
      codeChallenge: await challenge(),
      scope: overrides.scope ?? 'openid profile email',
      nonce: overrides.nonce === undefined ? 'test-nonce' : overrides.nonce,
    },
    now,
  )
  if (!result.ok) throw new Error(`no code: ${result.reason}`)
  return result.code
}

function exchange(code: string, now = NOW + 5, verifier = VERIFIER, on = client) {
  return exchangeAuthorizationCode(
    store,
    { issuer: ISSUER, client: on, code, redirectUri: REDIRECT, codeVerifier: verifier },
    now,
  )
}

function refresh(token: string, now = NOW + 10 * 60, on = client) {
  return refreshTokens(store, { issuer: ISSUER, client: on, refreshToken: token }, now)
}

function ok(result: TokenSet | TokenError): TokenSet {
  if ('error' in result) throw new Error(`token error: ${result.error} ${result.description}`)
  return result
}

async function claims(token: string, now = NOW + 5) {
  const verified = await verifyJwt(token, (kid) => verificationKey(store, kid, now))
  expect(verified).not.toBeNull()
  return verified!.payload
}

describe('the authorisation request', () => {
  function query(extra: Record<string, string> = {}) {
    return new URLSearchParams({
      client_id: client.clientId,
      redirect_uri: REDIRECT,
      response_type: 'code',
      scope: 'openid email unknown',
      code_challenge: 'a'.repeat(43),
      code_challenge_method: 'S256',
      state: 'test-state',
      ...extra,
    })
  }

  it('accepts a good request and cuts the scope to what is supported', () => {
    const result = checkAuthorisationRequest(client, query({ max_age: '300', prompt: 'login' }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.request.scope).toBe('openid email')
    expect(result.request.maxAge).toBe(300)
    expect([...result.request.prompts]).toEqual(['login'])
  })

  it('never redirects to an unknown client or an unregistered URL', () => {
    expect(checkAuthorisationRequest(null, query())).toMatchObject({ ok: false, toClient: false })
    expect(
      checkAuthorisationRequest(client, query({ redirect_uri: `${REDIRECT}/` })),
    ).toMatchObject({ ok: false, toClient: false, error: 'bad_redirect' })
  })

  it('sends other errors back to the client', () => {
    const cases: [Record<string, string>, string][] = [
      [{ response_type: 'token' }, 'unsupported_response_type'],
      [{ scope: 'email' }, 'invalid_scope'],
      [{ code_challenge_method: 'plain' }, 'invalid_request'],
      [{ code_challenge: 'short' }, 'invalid_request'],
      [{ prompt: 'none login' }, 'invalid_request'],
      [{ max_age: '-1' }, 'invalid_request'],
      [{ max_age: '1.5' }, 'invalid_request'],
      [{ nonce: 'n'.repeat(256) }, 'invalid_request'],
      [{ request: 'made-up' }, 'request_not_supported'],
    ]
    for (const [extra, error] of cases) {
      expect(checkAuthorisationRequest(client, query(extra)), JSON.stringify(extra)).toMatchObject({
        ok: false,
        toClient: true,
        error,
      })
    }
    expect(checkAuthorisationRequest({ ...client, disabled: true }, query())).toMatchObject({
      ok: false,
      toClient: true,
      error: 'access_denied',
    })
  })

  it('refuses a parameter sent twice (RFC 6749 section 3.1)', () => {
    const twice = (key: string, value: string) => {
      const params = query()
      params.append(key, value)
      return checkAuthorisationRequest(client, params)
    }
    // A repeated client or redirect URL is never redirected to.
    expect(twice('redirect_uri', REDIRECT)).toMatchObject({
      ok: false,
      toClient: false,
      error: 'invalid_request',
    })
    expect(twice('client_id', client.clientId)).toMatchObject({ ok: false, toClient: false })
    for (const [key, value] of [
      ['state', 'test-state-2'],
      ['scope', 'openid'],
      ['code_challenge', 'b'.repeat(43)],
      ['response_type', 'code'],
    ] as const) {
      expect(twice(key, value), key).toMatchObject({
        ok: false,
        toClient: true,
        error: 'invalid_request',
      })
    }
  })

  it('decides on prompt and max_age from auth_time', () => {
    const none = new Set(['none'])
    const login = new Set(['login'])
    const plain = new Set<string>()
    const at = NOW - 600
    expect(signInDecision({ prompts: plain, maxAge: null, authTime: at, now: NOW })).toBe('proceed')
    expect(signInDecision({ prompts: plain, maxAge: null, authTime: null, now: NOW })).toBe(
      'sign_in',
    )
    expect(signInDecision({ prompts: none, maxAge: null, authTime: null, now: NOW })).toBe(
      'login_required',
    )
    expect(signInDecision({ prompts: login, maxAge: null, authTime: at, now: NOW })).toBe('sign_in')
    expect(signInDecision({ prompts: plain, maxAge: 600, authTime: at, now: NOW })).toBe('proceed')
    expect(signInDecision({ prompts: plain, maxAge: 599, authTime: at, now: NOW })).toBe('sign_in')
    expect(signInDecision({ prompts: none, maxAge: 599, authTime: at, now: NOW })).toBe(
      'login_required',
    )
    expect(signInDecision({ prompts: none, maxAge: 0, authTime: NOW, now: NOW })).toBe('proceed')
  })

  it('builds the response URL with state and the issuer', () => {
    // A trailing slash on the configured issuer is dropped, as everywhere else.
    const url = new URL(
      authorisationResponseUrl(REDIRECT, { code: 'abc' }, 'test-state', `${ISSUER}/`),
    )
    expect(url.origin + url.pathname).toBe(REDIRECT)
    expect(Object.fromEntries(url.searchParams)).toEqual({
      code: 'abc',
      state: 'test-state',
      iss: ISSUER,
    })
  })

  it('normalises scope', () => {
    expect(normaliseScope('profile openid openid')).toBe('openid profile')
    expect(normaliseScope('profile')).toBeNull()
    expect(normaliseScope(null)).toBeNull()
  })
})

describe('codes', () => {
  it('stores only a hash of the code, for 60 seconds', async () => {
    const code = await issueCode()
    const row = await env.DB.prepare('SELECT * FROM oidc_authorization_codes').first<
      Record<string, unknown>
    >()
    expect(JSON.stringify(row)).not.toContain(code)
    expect(row!.expires_at).toBe(NOW + CODE_TTL_SECONDS)
    expect(row!.auth_time).toBe(NOW - HOUR)
  })

  it('refuses a code for a suspended, closed or unknown person, a dead session or a disabled client', async () => {
    const make = (personId: string, sessionId = session) =>
      createAuthorizationCode(
        store,
        {
          client,
          personId,
          sessionId,
          redirectUri: REDIRECT,
          codeChallenge: 'a'.repeat(43),
          scope: 'openid',
          nonce: null,
        },
        NOW,
      )
    const suspended = await activePerson(store, 'test.suspended', 'Test Suspended')
    await suspendPerson(store, suspended, NOW - 1)
    expect(await make(suspended)).toEqual({ ok: false, reason: 'account_disabled' })
    const closed = await activePerson(store, 'test.closed', 'Test Closed')
    await closePerson(store, closed, NOW - 1)
    expect(await make(closed)).toEqual({ ok: false, reason: 'account_disabled' })
    expect(await make('made-up-person-id')).toEqual({ ok: false, reason: 'account_disabled' })
    const expired = await addSession({ expiresAt: NOW })
    expect(await make(person, expired)).toEqual({ ok: false, reason: 'login_required' })
    expect(await make(person, 'f'.repeat(64))).toEqual({ ok: false, reason: 'login_required' })
    await setClientDisabled(store, client.id, true, NOW - 1)
    expect(await make(person)).toEqual({ ok: false, reason: 'client_disabled' })
    expect(await count('oidc_authorization_codes')).toBe(0)
  })

  it("refuses a code for one person on another person's live session", async () => {
    const other = await activePerson(store, 'test.other', 'Test Other')
    const theirs = await addSession({ mailbox: 'test.other' })
    const result = await createAuthorizationCode(
      store,
      {
        client,
        personId: person,
        sessionId: theirs,
        redirectUri: REDIRECT,
        codeChallenge: await challenge(),
        scope: 'openid',
        nonce: null,
      },
      NOW,
    )
    expect(result).toEqual({ ok: false, reason: 'login_required' })
    expect(await count('oidc_authorization_codes')).toBe(0)
    // Each on their own session is fine.
    await issueCode({ personId: other, sessionId: theirs })
    await issueCode()
  })

  it('refuses to store a request the route should not have passed', async () => {
    await expect(
      createAuthorizationCode(
        store,
        {
          client,
          personId: person,
          sessionId: session,
          redirectUri: `${REDIRECT}/`,
          codeChallenge: 'a'.repeat(43),
          scope: 'openid',
          nonce: null,
        },
        NOW,
      ),
    ).rejects.toThrow('authorisation_request_invalid')
  })
})

describe('code exchange', () => {
  it('issues signed tokens for the person, with sub as their id', async () => {
    const tokens = ok(await exchange(await issueCode()))
    expect(tokens).toMatchObject({
      token_type: 'Bearer',
      expires_in: 900,
      scope: 'openid profile email',
    })
    expect(tokens.refresh_token).toMatch(/^kmrt_/)
    const id = await claims(tokens.id_token)
    expect(id).toMatchObject({
      iss: ISSUER,
      sub: person,
      aud: client.clientId,
      azp: client.clientId,
      nonce: 'test-nonce',
      auth_time: NOW - HOUR,
      amr: ['hwk'],
      email: 'test.organiser@example.org',
      email_verified: true,
      name: 'Test Organiser',
      roles: [],
      group_roles: [],
      iat: NOW + 5,
      exp: NOW + 5 + 900,
    })
    const access = await verifyAccessToken(store, ISSUER, tokens.access_token, NOW + 5)
    expect(access).toMatchObject({
      sub: person,
      client_id: client.clientId,
      scope: 'openid profile email',
    })
    // An ID token is not an access token.
    expect(await verifyAccessToken(store, ISSUER, tokens.id_token, NOW + 5)).toBeNull()
    expect(
      await verifyAccessToken(store, 'https://other.example.org', tokens.access_token, NOW + 5),
    ).toBeNull()
    expect(await verifyAccessToken(store, ISSUER, tokens.access_token, NOW + 5 + 900)).toBeNull()
    // Only a hash of the refresh token is kept.
    const stored = await env.DB.prepare('SELECT * FROM oidc_refresh_tokens').all()
    expect(JSON.stringify(stored.results)).not.toContain(tokens.refresh_token)
  })

  it('refuses a token signed by the provider unless it is typed at+jwt', async () => {
    const key = await currentSigningKey(store, NOW)
    const payload = {
      iss: ISSUER,
      sub: person,
      aud: client.clientId,
      client_id: client.clientId,
      scope: 'openid',
      iat: NOW,
      exp: NOW + 900,
    }
    expect(await verifyAccessToken(store, ISSUER, await signJwt(payload, key), NOW + 5)).toBeNull()
    // The same claims typed at+jwt pass, so only the type refused it.
    const typed = await signJwt(payload, key, 'at+jwt')
    expect(await verifyAccessToken(store, ISSUER, typed, NOW + 5)).toMatchObject({ sub: person })
  })

  it('names the issuer without a trailing slash, however it was configured', async () => {
    const tokens = ok(
      await exchangeAuthorizationCode(
        store,
        {
          issuer: `${ISSUER}/`,
          client,
          code: await issueCode(),
          redirectUri: REDIRECT,
          codeVerifier: VERIFIER,
        },
        NOW + 5,
      ),
    )
    expect((await claims(tokens.id_token)).iss).toBe(ISSUER)
    expect(
      await verifyAccessToken(store, `${ISSUER}/`, tokens.access_token, NOW + 5),
    ).not.toBeNull()
  })

  it('leaves out email and name unless the scope asks for them', async () => {
    const tokens = ok(await exchange(await issueCode({ scope: 'openid', nonce: null })))
    const id = await claims(tokens.id_token)
    expect(id.email).toBeUndefined()
    expect(id.name).toBeUndefined()
    expect(id.nonce).toBeUndefined()
  })

  it('takes roles from role_assignments, with group roles apart', async () => {
    const leeds = await createGroup(
      store,
      { kind: 'local_group', slug: 'sample-group', name: 'Sample Group' },
      ACTOR,
      NOW - DAY,
    )
    await grantRoleToPerson(store, person, { role: 'secretary' }, ACTOR, NOW - HOUR)
    await grantRoleToPerson(
      store,
      person,
      { role: 'organiser', scopeGroupId: leeds },
      ACTOR,
      NOW - HOUR,
    )
    const ended = await grantRoleToPerson(store, person, { role: 'treasurer' }, ACTOR, NOW - HOUR)
    await endRole(store, ended, ACTOR, NOW - 1)

    const tokens = ok(await exchange(await issueCode()))
    const id = await claims(tokens.id_token)
    expect(id.roles).toEqual(['secretary'])
    expect(id.group_roles).toEqual([{ role: 'organiser', group: leeds }])
    const access = await verifyAccessToken(store, ISSUER, tokens.access_token, NOW + 5)
    expect(access?.roles).toEqual(['secretary'])

    // UserInfo reads roles live, so an ended role shows before the token runs out.
    const all = await env.DB.prepare(
      "SELECT id FROM role_assignments WHERE role = 'secretary'",
    ).first<{ id: string }>()
    await endRole(store, all!.id, ACTOR, NOW + 6)
    expect(await userInfo(store, access!, NOW + 7)).toMatchObject({
      sub: person,
      email: 'test.organiser@example.org',
      roles: [],
      group_roles: [{ role: 'organiser', group: leeds }],
    })
  })

  it('is single use, and a replayed code ends the tokens issued from it', async () => {
    const code = await issueCode()
    const first = ok(await exchange(code))
    expect(await count('oidc_refresh_tokens')).toBe(1)
    expect(await exchange(code, NOW + 6)).toEqual({
      error: 'invalid_grant',
      description: 'The code is invalid, expired or already used',
    })
    expect(await count('oidc_refresh_tokens')).toBe(0)
    expect(await refresh(first.refresh_token)).toMatchObject({ error: 'invalid_grant' })
  })

  it('refuses an expired code', async () => {
    const code = await issueCode()
    expect(await exchange(code, NOW + CODE_TTL_SECONDS)).toMatchObject({ error: 'invalid_grant' })
  })

  it('refuses the wrong PKCE verifier, and the code is then spent', async () => {
    const code = await issueCode()
    expect(await exchange(code, NOW + 5, `${VERIFIER}x`)).toEqual({
      error: 'invalid_grant',
      description: 'code_verifier does not match',
    })
    expect(await exchange(code, NOW + 6)).toMatchObject({ error: 'invalid_grant' })
    expect(await exchange(await issueCode(), NOW + 5, 'too-short')).toMatchObject({
      error: 'invalid_request',
    })
  })

  it('refuses a code from another client, or with another redirect URL', async () => {
    const other = (await findClient(store, (await addClient(store)).clientId))!
    const code = await issueCode()
    expect(await exchange(code, NOW + 5, VERIFIER, other)).toMatchObject({ error: 'invalid_grant' })
    // The other client's attempt does not spend it for the right client.
    ok(await exchange(code, NOW + 6))

    const second = await issueCode()
    const result = await exchangeAuthorizationCode(
      store,
      { issuer: ISSUER, client, code: second, redirectUri: `${REDIRECT}/`, codeVerifier: VERIFIER },
      NOW + 5,
    )
    expect(result).toEqual({ error: 'invalid_grant', description: 'redirect_uri does not match' })
  })

  it('refuses a person suspended between the code and the exchange', async () => {
    const code = await issueCode()
    // Suspending ends their sessions (#232), and the code goes with the session.
    await suspendPerson(store, person, NOW + 1)
    expect(await count('oidc_authorization_codes')).toBe(0)
    expect(await exchange(code)).toMatchObject({ error: 'invalid_grant' })
    expect(await count('oidc_refresh_tokens')).toBe(0)
  })

  it('refuses a suspended person even if a session were left running', async () => {
    const code = await issueCode()
    // The status alone, with the session still in place: the check doesn't rely on the session ending.
    await env.DB.prepare("UPDATE people SET status = 'suspended', suspended_at = ? WHERE id = ?")
      .bind(NOW + 1, person)
      .run()
    expect(await exchange(code)).toEqual({
      error: 'access_denied',
      description: 'account_disabled',
    })
    expect(await count('oidc_refresh_tokens')).toBe(0)
  })

  it("refuses the exchange when the session is no longer the person's own", async () => {
    const code = await issueCode()
    await env.DB.prepare('UPDATE sessions SET subject = ? WHERE id_hash = ?')
      .bind(subjectOf('test.someone-else'), session)
      .run()
    expect(await exchange(code)).toEqual({ error: 'invalid_grant', description: 'login_required' })
    expect(await count('oidc_refresh_tokens')).toBe(0)
  })

  it('refuses when the session has ended, or the client was switched off', async () => {
    const code = await issueCode()
    await env.DB.prepare('DELETE FROM sessions WHERE id_hash = ?').bind(session).run()
    // The code went with the session.
    expect(await count('oidc_authorization_codes')).toBe(0)
    expect(await exchange(code)).toMatchObject({ error: 'invalid_grant' })

    session = await addSession()
    const next = await issueCode()
    await setClientDisabled(store, client.id, true, NOW + 1)
    // Switching off ends the app's unused codes there and then (#399).
    expect(await count('oidc_authorization_codes')).toBe(0)
    expect(await exchange(next)).toMatchObject({ error: 'invalid_grant' })

    // And the exchange itself still checks, for a code that outlives the switch some other way.
    await setClientDisabled(store, client.id, false, NOW + 2)
    const last = await issueCode()
    await env.DB.prepare('UPDATE oidc_clients SET disabled = 1 WHERE id = ?').bind(client.id).run()
    expect(await exchange(last)).toEqual({ error: 'access_denied', description: 'client_disabled' })
  })
})

describe('refresh', () => {
  it('rotates: a new refresh token each time, and the old one is refused', async () => {
    const first = ok(await exchange(await issueCode()))
    const second = ok(await refresh(first.refresh_token))
    expect(second.refresh_token).not.toBe(first.refresh_token)
    const id = await claims(second.id_token, NOW + 600)
    expect(id).toMatchObject({ sub: person, auth_time: NOW - HOUR })
    expect(id.nonce).toBeUndefined()
    const third = ok(await refresh(second.refresh_token, NOW + 1200))
    expect(third.refresh_token).not.toBe(second.refresh_token)
  })

  it('ends the whole family when an old refresh token is used again', async () => {
    const first = ok(await exchange(await issueCode()))
    const second = ok(await refresh(first.refresh_token))
    // A second, unrelated family for the same person stays.
    const other = ok(await exchange(await issueCode(), NOW + 7))
    expect(await count('oidc_refresh_tokens')).toBe(3)

    expect(await refresh(first.refresh_token, NOW + 700)).toMatchObject({ error: 'invalid_grant' })
    // The replay took the newest token in its family with it.
    expect(await refresh(second.refresh_token, NOW + 800)).toMatchObject({ error: 'invalid_grant' })
    ok(await refresh(other.refresh_token, NOW + 900))
  })

  it('never outlives the session, and fails once it has ended', async () => {
    const short = await addSession({ expiresAt: NOW + HOUR })
    const tokens = ok(await exchange(await issueCode({ sessionId: short })))
    const row = await env.DB.prepare('SELECT expires_at FROM oidc_refresh_tokens').first<{
      expires_at: number
    }>()
    expect(row!.expires_at).toBe(NOW + HOUR)
    expect(await refresh(tokens.refresh_token, NOW + HOUR)).toMatchObject({
      error: 'invalid_grant',
    })
  })

  it('refuses a refresh token past its own expiry while the session is still live', async () => {
    const short = await addSession({ expiresAt: NOW + HOUR })
    const tokens = ok(await exchange(await issueCode({ sessionId: short })))
    // The session is extended; the refresh token keeps the end it was given.
    await env.DB.prepare('UPDATE sessions SET expires_at = ? WHERE id_hash = ?')
      .bind(NOW + 3 * HOUR, short)
      .run()
    expect(await refresh(tokens.refresh_token, NOW + HOUR + 60)).toEqual({
      error: 'invalid_grant',
      description: 'The refresh token is invalid, expired or already used',
    })
  })

  it("refuses a refresh once the session is no longer the person's own, and ends the family", async () => {
    const tokens = ok(await exchange(await issueCode()))
    await env.DB.prepare('UPDATE people SET oidc_sub = ? WHERE id = ?')
      .bind('test-sub-someone-else', person)
      .run()
    expect(await refresh(tokens.refresh_token)).toEqual({
      error: 'invalid_grant',
      description: 'login_required',
    })
    expect(await count('oidc_refresh_tokens')).toBe(0)
  })

  it('refuses a suspended or closed person: their refresh tokens end with their sessions', async () => {
    const tokens = ok(await exchange(await issueCode()))
    await suspendPerson(store, person, NOW + 60)
    expect(await count('oidc_refresh_tokens')).toBe(0)
    expect(await refresh(tokens.refresh_token)).toMatchObject({ error: 'invalid_grant' })

    const helper = await activePerson(store, 'test.closing', 'Test Closing')
    const helperSession = await addSession({ mailbox: 'test.closing' })
    const again = ok(
      await exchange(await issueCode({ personId: helper, sessionId: helperSession })),
    )
    await closePerson(store, helper, NOW + 60)
    expect(await refresh(again.refresh_token)).toMatchObject({ error: 'invalid_grant' })
  })

  it('refuses a suspended or closed person even if a session were left running, and ends the family', async () => {
    const tokens = ok(await exchange(await issueCode()))
    // The status alone, with the session still in place.
    await env.DB.prepare("UPDATE people SET status = 'suspended', suspended_at = ? WHERE id = ?")
      .bind(NOW + 60, person)
      .run()
    expect(await refresh(tokens.refresh_token)).toEqual({
      error: 'access_denied',
      description: 'account_disabled',
    })
    expect(await count('oidc_refresh_tokens')).toBe(0)

    const helper = await activePerson(store, 'test.closing', 'Test Closing')
    const helperSession = await addSession({ mailbox: 'test.closing' })
    const again = ok(
      await exchange(await issueCode({ personId: helper, sessionId: helperSession })),
    )
    await env.DB.prepare("UPDATE people SET status = 'closed', closed_at = ? WHERE id = ?")
      .bind(NOW + 60, helper)
      .run()
    expect(await refresh(again.refresh_token)).toMatchObject({ error: 'access_denied' })
  })

  it('refuses a refresh token sent by another client', async () => {
    const other = (await findClient(store, (await addClient(store)).clientId))!
    const tokens = ok(await exchange(await issueCode()))
    expect(await refresh(tokens.refresh_token, NOW + 600, other)).toMatchObject({
      error: 'invalid_grant',
    })
    ok(await refresh(tokens.refresh_token))
  })

  it('revokes a family, and ignores unknown tokens', async () => {
    const tokens = ok(await exchange(await issueCode()))
    const next = ok(await refresh(tokens.refresh_token))
    await revokeRefreshToken(store, client, 'kmrt_made_up')
    expect(await count('oidc_refresh_tokens')).toBe(2)
    await revokeRefreshToken(store, client, tokens.refresh_token)
    expect(await count('oidc_refresh_tokens')).toBe(0)
    expect(await refresh(next.refresh_token, NOW + 700)).toMatchObject({ error: 'invalid_grant' })
  })

  it('ends everything a person holds when asked', async () => {
    ok(await exchange(await issueCode()))
    await issueCode()
    await revokeAllForPerson(store, person)
    expect(await count('oidc_refresh_tokens')).toBe(0)
    expect(await count('oidc_authorization_codes')).toBe(0)
  })

  it('removes codes and tokens with the person', async () => {
    ok(await exchange(await issueCode()))
    await env.DB.prepare('DELETE FROM people WHERE id = ?').bind(person).run()
    expect(await count('oidc_refresh_tokens')).toBe(0)
    expect(await count('oidc_authorization_codes')).toBe(0)
  })
})

describe('userinfo', () => {
  it('refuses a person who can no longer sign in, or a client switched off', async () => {
    const tokens = ok(await exchange(await issueCode()))
    const access = (await verifyAccessToken(store, ISSUER, tokens.access_token, NOW + 5))!
    expect(await userInfo(store, access, NOW + 6)).not.toBeNull()
    await setClientDisabled(store, client.id, true, NOW + 6)
    expect(await userInfo(store, access, NOW + 7)).toBeNull()
    await setClientDisabled(store, client.id, false, NOW + 7)
    await suspendPerson(store, person, NOW + 8)
    expect(await userInfo(store, access, NOW + 9)).toBeNull()
  })

  it('works for an invited person on their first sign-in', async () => {
    const invited = await invitePerson(
      store,
      {
        kind: 'managed',
        callName: 'Test Invited',
        mailbox: 'test.invited',
        domain: 'example.org',
        oidcSub: 'test-sub-test.invited',
      },
      ACTOR,
      NOW - HOUR,
    )
    const theirs = await addSession({ mailbox: 'test.invited' })
    const tokens = ok(await exchange(await issueCode({ personId: invited, sessionId: theirs })))
    expect((await claims(tokens.id_token)).email).toBe('test.invited@example.org')
  })

  it('gives an own-email helper no code on a Kinmeet mail session until #232', async () => {
    // Own-email helpers have no `oidc_sub`, so no mail session is theirs.
    // #232 adds `sessions.person_id` for their own platform sessions.
    const helper = await invitePerson(
      store,
      { kind: 'own_email', callName: 'Test Helper', address: 'test.helper@example.com' },
      ACTOR,
      NOW - HOUR,
    )
    const result = await createAuthorizationCode(
      store,
      {
        client,
        personId: helper,
        sessionId: session,
        redirectUri: REDIRECT,
        codeChallenge: await challenge(),
        scope: 'openid',
        nonce: null,
      },
      NOW,
    )
    expect(result).toEqual({ ok: false, reason: 'login_required' })
  })
})

describe('discovery', () => {
  it('describes the provider under the issuer', () => {
    const doc = discoveryDocument(`${ISSUER}/`)
    expect(doc.issuer).toBe(ISSUER)
    expect(doc.jwks_uri).toBe(`${ISSUER}/oauth/jwks`)
    expect(doc.code_challenge_methods_supported).toEqual(['S256'])
    expect(doc.id_token_signing_alg_values_supported).toEqual(['ES256'])
    expect(doc.scopes_supported).toEqual(['openid', 'profile', 'email'])
  })
})
