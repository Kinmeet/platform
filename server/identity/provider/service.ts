/**
 * The OpenID Connect provider: codes with PKCE, tokens, refresh and access
 * checks (ADR-0016 "The provider", #233).
 *
 * Ported from the Kinmeet mail fork (`server/lib/oidc/service.ts` and the
 * checks in its authorisation route, AGPL-3.0). What is the same:
 *
 * - authorisation code flow, PKCE with S256 only, codes for 60 seconds;
 * - the code is burnt before anything else, so two exchanges can't both win;
 * - refresh tokens rotate on every use, and a replayed one ends its family;
 * - access is checked when a code is issued, when it is exchanged and on
 *   every refresh, so a suspension takes effect at the next refresh;
 * - `prompt=login`, `prompt=none` and `max_age`.
 *
 * What changes:
 *
 * - **People and roles** come from `people` and `role_assignments`. `sub`
 *   is the person's id. Suspended or closed people (`canSignIn`) get no
 *   codes, and their refresh fails and ends the family.
 * - **No per-client roles table.** Roles are claims from `role_assignments`.
 *   A client may name the roles and groups whose people may use it
 *   (`mayUseClient`, migration 0021); anyone else is refused, as the fork
 *   refused anyone with no role in the app.
 * - **A replayed code ends the tokens issued from it** (RFC 6749 section
 *   4.1.2). The fork only refused it.
 * - **The session** is the platform's `sessions` row, and must be the
 *   person's own: every access check matches its `subject` to the person.
 *   Codes and tokens are deleted with it (ON DELETE CASCADE), and a refresh
 *   token never outlives it.
 * - **No globals:** every function takes the `IdentityStore` and the time.
 *
 * Codes and tokens are random 256-bit values and stored only as SHA-256
 * hashes. Errors and results carry codes, never a person's details.
 */
import { and, eq, gt, isNull } from 'drizzle-orm'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import type { P4Role } from '../../../shared/privacy/roles'
import { people, type Person } from '../../db/schema/identity'
import {
  oidcAuthorizationCodes,
  oidcClients,
  oidcRefreshTokens,
  type OidcClient,
} from '../../db/schema/oidc'
import { base64url, pkceChallenge, sha256Hex } from '../../utils/auth/crypto'
import { canSignIn, getPerson, readPerson } from '../people'
import { activeGrants, unscopedRoles, type Grant } from '../roles'
import { IdentityError, nowSeconds, type IdentityStore } from '../store'
import { isRegisteredRedirectUri, mayUseClient } from './clients'
import { currentSigningKey, verificationKey } from './keys'
import { signJwt, timingSafeEqual, verifyJwt, type JwtPayload } from './jwt'

/** ID and access tokens last this long; a refresh re-checks access each time. */
export const TOKEN_TTL_SECONDS = 15 * 60
export const CODE_TTL_SECONDS = 60
/** The longest a session lasts (own-email helpers, ADR-0016), and so the longest a refresh token can. */
export const MAX_REFRESH_SECONDS = 7 * 24 * 60 * 60

export const SUPPORTED_SCOPES = ['openid', 'profile', 'email'] as const

const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/
const MAX_STATE_LENGTH = 1024
const MAX_NONCE_LENGTH = 255

/**
 * The columns of the platform `sessions` table (migration 0009) the provider
 * reads. Not exported, and not in `server/db/schema/`, so it isn't a second
 * description of the table: #232 describes `sessions` for Drizzle, and this
 * then uses that.
 */
const sessions = sqliteTable('sessions', {
  idHash: text('id_hash').primaryKey(),
  subject: text('subject').notNull(),
  amr: text('amr').notNull(),
  authTime: integer('auth_time').notNull(),
  reassertedAt: integer('reasserted_at'),
  expiresAt: integer('expires_at').notNull(),
})

interface SessionFacts {
  id: string
  /** Who signed in on it: `mail:<sub>` or `person:<id>` (migration 0019). */
  subject: string
  amr: string[]
  /**
   * When the person last proved who they are on this session: the sign-in,
   * or a later passkey re-check (`reasserted_at`), whichever is newer. This
   * is the `auth_time` that `prompt=login` and `max_age` are measured by.
   */
  authTime: number
  expiresAt: number
}

/**
 * The issuer as it appears everywhere: in discovery, in `iss` and in the
 * authorisation response, without a trailing slash. Every use goes through
 * this, so a configured `https://kinmeet.org.uk/` can't give two issuers.
 */
export function normaliseIssuer(issuer: string): string {
  return issuer.replace(/\/+$/, '')
}

function random(bytes = 32): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)))
}

/** The requested scope, cut to what is supported, or `null` without `openid`. */
export function normaliseScope(scope: string | null | undefined): string | null {
  const requested = new Set((scope ?? '').split(' ').filter(Boolean))
  if (!requested.has('openid')) return null
  return SUPPORTED_SCOPES.filter((value) => requested.has(value)).join(' ')
}

// ---------------------------------------------------------------------------
// The authorisation request, as pure checks for the route (#232 adds it).

export interface AuthorisationRequest {
  client: OidcClient
  redirectUri: string
  scope: string
  codeChallenge: string
  nonce: string | null
  state: string | null
  prompts: ReadonlySet<string>
  maxAge: number | null
}

export type AuthorisationRequestResult =
  | { ok: true; request: AuthorisationRequest }
  /**
   * `toClient: false` means the client or its redirect URL can't be trusted,
   * so the error is shown on the platform's own page, never redirected.
   */
  | { ok: false; toClient: boolean; error: string; description: string }

/** Checks an authorisation request's query against the client it names. */
export function checkAuthorisationRequest(
  client: OidcClient | null,
  query: URLSearchParams,
): AuthorisationRequestResult {
  const stop = (error: string, description: string) =>
    ({ ok: false, toClient: false, error, description }) as const
  const fail = (error: string, description: string) =>
    ({ ok: false, toClient: true, error, description }) as const

  if (!client) return stop('unknown_client', 'The client is not registered')
  // No parameter may be sent twice (RFC 6749 section 3.1). A repeated client
  // or redirect URL can't be trusted, so that error is never redirected.
  const repeated = [...new Set(query.keys())].filter((key) => query.getAll(key).length > 1)
  if (repeated.includes('client_id') || repeated.includes('redirect_uri')) {
    return stop('invalid_request', 'client_id and redirect_uri must be sent once')
  }
  const redirectUri = query.get('redirect_uri')
  if (!redirectUri || !isRegisteredRedirectUri(client, redirectUri)) {
    return stop('bad_redirect', 'redirect_uri is not registered for this client')
  }
  if (repeated.length > 0) return fail('invalid_request', 'Each parameter must be sent once')
  const state = query.get('state')
  if (state !== null && state.length > MAX_STATE_LENGTH) {
    return fail('invalid_request', 'state is too long')
  }
  if (client.disabled) return fail('access_denied', 'This client is switched off')
  if (query.get('request') || query.get('request_uri')) {
    return fail('request_not_supported', 'Request objects are not supported')
  }
  if (query.get('response_type') !== 'code') {
    return fail('unsupported_response_type', 'Only response_type=code is supported')
  }
  const scope = normaliseScope(query.get('scope'))
  if (!scope) return fail('invalid_scope', 'scope must include openid')
  const codeChallenge = query.get('code_challenge')
  if (
    !codeChallenge ||
    !CHALLENGE.test(codeChallenge) ||
    query.get('code_challenge_method') !== 'S256'
  ) {
    return fail('invalid_request', 'PKCE with code_challenge_method=S256 is required')
  }
  const nonce = query.get('nonce')
  if (nonce !== null && (nonce.length < 1 || nonce.length > MAX_NONCE_LENGTH)) {
    return fail('invalid_request', 'nonce must be 1 to 255 characters')
  }
  const prompts = new Set((query.get('prompt') ?? '').split(' ').filter(Boolean))
  if (prompts.has('none') && prompts.size > 1) {
    return fail('invalid_request', 'prompt=none cannot be combined')
  }
  const maxAgeValue = query.get('max_age')
  const maxAge = maxAgeValue === null ? null : Number(maxAgeValue)
  if (maxAge !== null && (!/^\d{1,10}$/.test(maxAgeValue!) || !Number.isSafeInteger(maxAge))) {
    return fail('invalid_request', 'max_age must be a whole number of seconds')
  }
  return {
    ok: true,
    request: { client, redirectUri, scope, codeChallenge, nonce, state, prompts, maxAge },
  }
}

export type SignInDecision =
  /** Signed in recently enough: issue a code. */
  | 'proceed'
  /** Send the person to sign in, then back without `prompt=login`. */
  | 'sign_in'
  /** `prompt=none`, but the person would have to sign in: tell the client. */
  | 'login_required'

/**
 * What `prompt` and `max_age` ask for, given when the session last proved
 * who the person is (`auth_time`). Pure, so the route only acts on it.
 */
export function signInDecision(input: {
  prompts: ReadonlySet<string>
  maxAge: number | null
  /** The session's `auth_time`, or `null` when nobody is signed in. */
  authTime: number | null
  now: number
}): SignInDecision {
  const silent = input.prompts.has('none')
  if (input.authTime === null) return silent ? 'login_required' : 'sign_in'
  const tooOld = input.maxAge !== null && input.now - input.authTime > input.maxAge
  if (input.prompts.has('login') || tooOld) return silent ? 'login_required' : 'sign_in'
  return 'proceed'
}

/** The URL the browser goes back to, with the issuer (RFC 9207) and `state`. */
export function authorisationResponseUrl(
  redirectUri: string,
  params: Record<string, string>,
  state: string | null,
  issuer: string,
): string {
  const target = new URL(redirectUri)
  for (const [key, value] of Object.entries(params)) target.searchParams.set(key, value)
  if (state !== null) target.searchParams.set('state', state)
  target.searchParams.set('iss', normaliseIssuer(issuer))
  return target.toString()
}

// ---------------------------------------------------------------------------
// Access checks.

export type AccessFailure =
  | 'login_required'
  | 'account_disabled'
  | 'client_disabled'
  /** The client names roles or groups, and the person has none of them. */
  | 'client_not_allowed'

async function liveSession(
  store: IdentityStore,
  sessionId: string,
  now: number,
): Promise<SessionFacts | null> {
  const rows = await store.db
    .select()
    .from(sessions)
    .where(and(eq(sessions.idHash, sessionId), gt(sessions.expiresAt, now)))
    .limit(1)
  const row = rows[0]
  if (!row) return null
  let amr: string[] = []
  try {
    const parsed: unknown = JSON.parse(row.amr)
    if (Array.isArray(parsed)) amr = parsed.filter((v): v is string => typeof v === 'string')
  } catch {
    amr = []
  }
  return {
    id: row.idHash,
    subject: row.subject,
    amr,
    authTime: Math.max(row.authTime, row.reassertedAt ?? 0),
    expiresAt: row.expiresAt,
  }
}

/**
 * The session subjects that mean this person signed in: a platform session
 * is `person:` and their id (migration 0019); a Kinmeet mail session, until
 * the switch-over, is `mail:` and their `oidc_sub`.
 */
export function sessionIsTheirs(session: { subject: string }, person: Person): boolean {
  if (session.subject === `person:${person.id}`) return true
  return person.oidcSub !== null && session.subject === `mail:${person.oidcSub}`
}

/**
 * Everything a sign-in to a client needs: the client switched on, the
 * person able to sign in, and their own platform session still live. Read
 * at each step, so a suspension or a sign-out is seen at once, and a
 * session that is someone else's is refused like one that has ended.
 */
export async function checkAccess(
  store: IdentityStore,
  client: Pick<OidcClient, 'id'>,
  personId: string,
  sessionId: string,
  now: number = nowSeconds(),
): Promise<
  { ok: true; person: Person; session: SessionFacts } | { ok: false; reason: AccessFailure }
> {
  const fresh = await store.db
    .select({
      disabled: oidcClients.disabled,
      allowedRoles: oidcClients.allowedRoles,
      allowedGroups: oidcClients.allowedGroups,
    })
    .from(oidcClients)
    .where(eq(oidcClients.id, client.id))
    .limit(1)
  if (!fresh[0] || fresh[0].disabled) return { ok: false, reason: 'client_disabled' }
  const person = await getPerson(store, personId)
  if (!person || !canSignIn(person)) return { ok: false, reason: 'account_disabled' }
  const session = await liveSession(store, sessionId, now)
  if (!session || !sessionIsTheirs(session, person)) return { ok: false, reason: 'login_required' }
  if (!(await mayUseClient(store, fresh[0], person.id, now))) {
    return { ok: false, reason: 'client_not_allowed' }
  }
  return { ok: true, person, session }
}

// ---------------------------------------------------------------------------
// Codes.

export interface NewCode {
  client: OidcClient
  /** The signed-in person (`people.id`). */
  personId: string
  /** The platform session (`sessions.id_hash`) they are signed in with. */
  sessionId: string
  redirectUri: string
  codeChallenge: string
  scope: string
  nonce: string | null
}

/**
 * Issues a one-time code for a signed-in person. The route has run
 * `checkAuthorisationRequest` and `signInDecision`; the request is checked
 * again here, so a route mistake can't issue a code it shouldn't.
 */
export async function createAuthorizationCode(
  store: IdentityStore,
  input: NewCode,
  now: number = nowSeconds(),
): Promise<{ ok: true; code: string } | { ok: false; reason: AccessFailure }> {
  if (
    !isRegisteredRedirectUri(input.client, input.redirectUri) ||
    !CHALLENGE.test(input.codeChallenge) ||
    normaliseScope(input.scope) !== input.scope ||
    (input.nonce !== null && (input.nonce.length < 1 || input.nonce.length > MAX_NONCE_LENGTH))
  ) {
    throw new IdentityError('authorisation_request_invalid')
  }
  const access = await checkAccess(store, input.client, input.personId, input.sessionId, now)
  if (!access.ok) return access
  const code = random()
  await store.db.insert(oidcAuthorizationCodes).values({
    id: crypto.randomUUID(),
    codeHash: await sha256Hex(code),
    clientId: input.client.id,
    personId: input.personId,
    sessionId: input.sessionId,
    familyId: crypto.randomUUID(),
    redirectUri: input.redirectUri,
    codeChallenge: input.codeChallenge,
    scope: input.scope,
    nonce: input.nonce,
    authTime: access.session.authTime,
    expiresAt: now + CODE_TTL_SECONDS,
    createdAt: now,
  })
  return { ok: true, code }
}

// ---------------------------------------------------------------------------
// Tokens.

export interface TokenError {
  error: 'invalid_grant' | 'invalid_request' | 'access_denied'
  description: string
}

export interface TokenSet {
  access_token: string
  token_type: 'Bearer'
  expires_in: number
  id_token: string
  refresh_token: string
  scope: string
}

export interface RoleClaims {
  /** Roles across the whole network, for `permissionsFor()`. */
  roles: P4Role[]
  /** Roles in one local group, by the group's opaque id. */
  group_roles: { role: P4Role; group: string }[]
}

/** The role claims for a person's current grants. */
export function roleClaims(grants: readonly Grant[]): RoleClaims {
  return {
    roles: unscopedRoles(grants),
    group_roles: grants
      .filter((grant): grant is Grant & { groupId: string } => grant.groupId !== null)
      .map((grant) => ({ role: grant.role, group: grant.groupId })),
  }
}

/** `email` and `profile` claims, opened only when the scope asks for them. */
async function profileClaims(store: IdentityStore, person: Person, scope: string) {
  const scopes = new Set(scope.split(' '))
  if (!scopes.has('email') && !scopes.has('profile')) return {}
  const open = await readPerson(store, person)
  return {
    ...(scopes.has('email') ? { email: open.loginEmail, email_verified: true } : {}),
    ...(scopes.has('profile') ? { name: open.callName } : {}),
  }
}

function denied(reason: AccessFailure): TokenError {
  return {
    error: reason === 'login_required' ? 'invalid_grant' : 'access_denied',
    description: reason,
  }
}

async function issueTokens(
  store: IdentityStore,
  input: {
    issuer: string
    client: OidcClient
    person: Person
    session: SessionFacts
    scope: string
    nonce: string | null
    authTime: number
    familyId: string
  },
  now: number,
): Promise<TokenSet> {
  const key = await currentSigningKey(store, now)
  const claims = roleClaims(await activeGrants(store, input.person.id, now))
  const base = {
    iss: normaliseIssuer(input.issuer),
    sub: input.person.id,
    aud: input.client.clientId,
    iat: now,
    exp: now + TOKEN_TTL_SECONDS,
  }
  const idToken = await signJwt(
    {
      ...base,
      azp: input.client.clientId,
      auth_time: input.authTime,
      amr: input.session.amr,
      ...(input.nonce ? { nonce: input.nonce } : {}),
      ...(await profileClaims(store, input.person, input.scope)),
      ...claims,
    },
    key,
  )
  const accessToken = await signJwt(
    {
      ...base,
      client_id: input.client.clientId,
      jti: random(16),
      scope: input.scope,
      ...claims,
    },
    key,
    'at+jwt',
  )
  const refreshToken = `kmrt_${random()}`
  await store.db.insert(oidcRefreshTokens).values({
    id: crypto.randomUUID(),
    tokenHash: await sha256Hex(refreshToken),
    familyId: input.familyId,
    clientId: input.client.id,
    personId: input.person.id,
    sessionId: input.session.id,
    scope: input.scope,
    authTime: input.authTime,
    // Never outlives the platform session it came from.
    expiresAt: Math.min(input.session.expiresAt, now + MAX_REFRESH_SECONDS),
    createdAt: now,
  })
  return {
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: TOKEN_TTL_SECONDS,
    id_token: idToken,
    refresh_token: refreshToken,
    scope: input.scope,
  }
}

async function endFamily(store: IdentityStore, familyId: string): Promise<void> {
  await store.db.delete(oidcRefreshTokens).where(eq(oidcRefreshTokens.familyId, familyId))
}

/** Exchanges a code for tokens (the client is already authenticated). */
export async function exchangeAuthorizationCode(
  store: IdentityStore,
  input: {
    issuer: string
    client: OidcClient
    code: string
    redirectUri: string | null
    codeVerifier: string | null
  },
  now: number = nowSeconds(),
): Promise<TokenSet | TokenError> {
  if (!input.codeVerifier || !VERIFIER.test(input.codeVerifier)) {
    return {
      error: 'invalid_request',
      description: 'code_verifier is required (43 to 128 characters)',
    }
  }
  const codeHash = await sha256Hex(input.code)
  // Burn the code first, so two exchanges at once can't both succeed.
  const [code] = await store.db
    .update(oidcAuthorizationCodes)
    .set({ usedAt: now })
    .where(
      and(
        eq(oidcAuthorizationCodes.codeHash, codeHash),
        eq(oidcAuthorizationCodes.clientId, input.client.id),
        isNull(oidcAuthorizationCodes.usedAt),
        gt(oidcAuthorizationCodes.expiresAt, now),
      ),
    )
    .returning()
  if (!code) {
    // A code used before has been replayed: end whatever it was exchanged for.
    const [replayed] = await store.db
      .select({ familyId: oidcAuthorizationCodes.familyId, usedAt: oidcAuthorizationCodes.usedAt })
      .from(oidcAuthorizationCodes)
      .where(
        and(
          eq(oidcAuthorizationCodes.codeHash, codeHash),
          eq(oidcAuthorizationCodes.clientId, input.client.id),
        ),
      )
      .limit(1)
    if (replayed?.usedAt != null) await endFamily(store, replayed.familyId)
    return { error: 'invalid_grant', description: 'The code is invalid, expired or already used' }
  }
  if (input.redirectUri !== code.redirectUri) {
    return { error: 'invalid_grant', description: 'redirect_uri does not match' }
  }
  // An address taken off the app since the code was issued is refused at once (#399).
  if (!isRegisteredRedirectUri(input.client, code.redirectUri)) {
    return { error: 'invalid_grant', description: 'redirect_uri is no longer registered' }
  }
  if (!timingSafeEqual(await pkceChallenge(input.codeVerifier), code.codeChallenge)) {
    return { error: 'invalid_grant', description: 'code_verifier does not match' }
  }
  const access = await checkAccess(store, input.client, code.personId, code.sessionId, now)
  if (!access.ok) return denied(access.reason)
  return issueTokens(
    store,
    {
      issuer: input.issuer,
      client: input.client,
      person: access.person,
      session: access.session,
      scope: code.scope,
      nonce: code.nonce,
      authTime: code.authTime,
      familyId: code.familyId,
    },
    now,
  )
}

/** Swaps a refresh token for new tokens and a new refresh token. */
export async function refreshTokens(
  store: IdentityStore,
  input: { issuer: string; client: OidcClient; refreshToken: string },
  now: number = nowSeconds(),
): Promise<TokenSet | TokenError> {
  const tokenHash = await sha256Hex(input.refreshToken)
  const [used] = await store.db
    .update(oidcRefreshTokens)
    .set({ usedAt: now })
    .where(
      and(
        eq(oidcRefreshTokens.tokenHash, tokenHash),
        eq(oidcRefreshTokens.clientId, input.client.id),
        isNull(oidcRefreshTokens.usedAt),
        gt(oidcRefreshTokens.expiresAt, now),
      ),
    )
    .returning()
  if (!used) {
    // A token that exists but was used (or has run out) is a replay: end the whole family.
    const [replayed] = await store.db
      .select({ familyId: oidcRefreshTokens.familyId })
      .from(oidcRefreshTokens)
      .where(
        and(
          eq(oidcRefreshTokens.tokenHash, tokenHash),
          eq(oidcRefreshTokens.clientId, input.client.id),
        ),
      )
      .limit(1)
    if (replayed) await endFamily(store, replayed.familyId)
    return {
      error: 'invalid_grant',
      description: 'The refresh token is invalid, expired or already used',
    }
  }
  const access = await checkAccess(store, input.client, used.personId, used.sessionId, now)
  if (!access.ok) {
    await endFamily(store, used.familyId)
    return denied(access.reason)
  }
  return issueTokens(
    store,
    {
      issuer: input.issuer,
      client: input.client,
      person: access.person,
      session: access.session,
      scope: used.scope,
      nonce: null,
      authTime: used.authTime,
      familyId: used.familyId,
    },
    now,
  )
}

/** Ends a refresh token's family. Unknown tokens are ignored, as RFC 7009 asks. */
export async function revokeRefreshToken(
  store: IdentityStore,
  client: Pick<OidcClient, 'id'>,
  token: string,
): Promise<void> {
  const [row] = await store.db
    .select({ familyId: oidcRefreshTokens.familyId })
    .from(oidcRefreshTokens)
    .where(
      and(
        eq(oidcRefreshTokens.tokenHash, await sha256Hex(token)),
        eq(oidcRefreshTokens.clientId, client.id),
      ),
    )
    .limit(1)
  if (row) await endFamily(store, row.familyId)
}

/**
 * Ends every code and refresh token a person holds, for the request that
 * suspends or closes them (plan 5.5). Their sessions ending does the same
 * through the cascade; this does not wait for that.
 */
export async function revokeAllForPerson(store: IdentityStore, personId: string): Promise<void> {
  await store.db.batch([
    store.db.delete(oidcRefreshTokens).where(eq(oidcRefreshTokens.personId, personId)),
    store.db.delete(oidcAuthorizationCodes).where(eq(oidcAuthorizationCodes.personId, personId)),
  ])
}

/** Checks an access token this provider issued, and returns its claims, or `null`. */
export async function verifyAccessToken(
  store: IdentityStore,
  issuer: string,
  token: string,
  now: number = nowSeconds(),
): Promise<JwtPayload | null> {
  const verified = await verifyJwt(token, (kid) => verificationKey(store, kid, now))
  if (!verified || verified.header.typ !== 'at+jwt') return null
  const { payload } = verified
  if (
    payload.iss !== normaliseIssuer(issuer) ||
    typeof payload.sub !== 'string' ||
    typeof payload.client_id !== 'string'
  ) {
    return null
  }
  if (typeof payload.exp !== 'number' || payload.exp <= now) return null
  return payload
}

/**
 * The UserInfo answer for a checked access token: who it is, and their
 * roles read live, so a change shows before the token runs out. `null` if
 * the person can no longer sign in.
 */
export async function userInfo(
  store: IdentityStore,
  claims: JwtPayload,
  now: number = nowSeconds(),
): Promise<Record<string, unknown> | null> {
  if (typeof claims.sub !== 'string' || typeof claims.client_id !== 'string') return null
  const client = await store.db
    .select({
      disabled: oidcClients.disabled,
      allowedRoles: oidcClients.allowedRoles,
      allowedGroups: oidcClients.allowedGroups,
    })
    .from(oidcClients)
    .where(eq(oidcClients.clientId, claims.client_id))
    .limit(1)
  if (!client[0] || client[0].disabled) return null
  const rows = await store.db.select().from(people).where(eq(people.id, claims.sub)).limit(1)
  const person = rows[0]
  if (!person || !canSignIn(person)) return null
  if (!(await mayUseClient(store, client[0], person.id, now))) return null
  const scope = typeof claims.scope === 'string' ? claims.scope : 'openid'
  return {
    sub: person.id,
    ...(await profileClaims(store, person, scope)),
    ...roleClaims(await activeGrants(store, person.id, now)),
  }
}
