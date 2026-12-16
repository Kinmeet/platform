/**
 * Sign-in sessions (#174, ADR-0011; ADR-0016 "Sessions", #232).
 *
 * The cookie holds a random value; the `sessions` table holds only its
 * SHA-256. One table holds two kinds of session:
 *
 * - **Kinmeet mail** (`mail:<sub>`, ADR-0012). Every 15 minutes the session
 *   asks Kinmeet mail again, with its refresh token, whether the person may
 *   still be here and with which roles. A refusal ends the session at once.
 *   Only one request does that re-check at a time (a compare-and-set on
 *   `checked_at`), because the provider treats a refresh token used twice as
 *   stolen and ends the whole chain.
 * - **Platform passkey** (`person:<id>`). Nothing about the person is kept
 *   here; the actor is built from `people` and `role_assignments` on every
 *   request (`personActor` in actor.ts), so there is nothing to re-check.
 */
import type { D1Database } from '@cloudflare/workers-types'
import type { H3Event } from 'h3'
import { deleteCookie, getCookie, setCookie } from 'h3'
import { knownRoles } from '../../../shared/auth/permissions'
import type { P4Role } from '../../../shared/privacy/roles'
import type { AuthConfig } from './config'
import { randomToken, seal, sha256Hex, unseal } from './crypto'
import {
  ProviderRefused,
  isTwoStep,
  refreshTokens,
  revokeToken,
  verifyIdToken,
  type IdClaims,
} from './oidc'

export const SESSION_COOKIE = '__Host-kinmeet_session'
/** Absolute session length for managed accounts and mail sessions: 12 hours (plan 5.2). */
export const SESSION_SECONDS = 12 * 60 * 60
/** Absolute session length for own-email helpers: 7 days (ADR-0016). */
export const OWN_EMAIL_SESSION_SECONDS = 7 * 24 * 60 * 60

/** How long a platform session lasts for this kind of account (ADR-0016 "Sessions"). */
export function sessionSecondsFor(kind: 'managed' | 'own_email'): number {
  return kind === 'own_email' ? OWN_EMAIL_SESSION_SECONDS : SESSION_SECONDS
}

/** The prefix of a platform session's subject; the rest is the person's id. */
export const PERSON_SUBJECT = 'person:'
/** How often the provider is asked again (matches its 15-minute tokens). */
export const RECHECK_SECONDS = 15 * 60

export interface SessionRow {
  id_hash: string
  subject: string
  /** Platform sessions only. */
  person_id: string | null
  /** Mail sessions only, as are `display_name`, `roles` and `refresh_ciphertext`. */
  address: string | null
  display_name: string | null
  roles: string | null
  amr: string
  auth_time: number
  reasserted_at: number | null
  refresh_ciphertext: string | null
  checked_at: number
  created_at: number
  expires_at: number
}

export interface Session {
  idHash: string
  subject: string
  /** Set for a platform session; null for a Kinmeet mail session. */
  personId: string | null
  /** Mail sessions only: empty for a platform session, whose actor is built from `people`. */
  address: string
  name: string
  roles: P4Role[]
  amr: string[]
  authTime: number
  reassertedAt: number | null
}

/** The platform's id for a mail account: stable, never an address. */
export function subjectId(sub: string): string {
  return `mail:${sub}`
}

/** Whether the provider's answer lets this person in: two steps, our domain, a known role. */
export function admissible(
  config: AuthConfig,
  claims: IdClaims,
): { ok: true; roles: P4Role[] } | { ok: false; reason: string } {
  if (!isTwoStep(claims.amr)) return { ok: false, reason: 'two_step_required' }
  const at = claims.email.lastIndexOf('@')
  if (at < 1 || claims.email.slice(at + 1) !== config.addressDomain) {
    return { ok: false, reason: 'address_not_allowed' }
  }
  const roles = knownRoles(claims.roles)
  if (roles.length === 0) return { ok: false, reason: 'no_role' }
  return { ok: true, roles }
}

function toSession(row: SessionRow): Session {
  const parse = (value: string): unknown => {
    try {
      return JSON.parse(value)
    } catch {
      return []
    }
  }
  const amr = parse(row.amr)
  return {
    idHash: row.id_hash,
    subject: row.subject,
    personId: row.person_id,
    address: row.address ?? '',
    name: row.display_name ?? '',
    roles: row.roles === null ? [] : knownRoles(parse(row.roles)),
    amr: Array.isArray(amr) ? amr.filter((v): v is string => typeof v === 'string') : [],
    authTime: row.auth_time,
    reassertedAt: row.reasserted_at,
  }
}

export function setSessionCookie(event: H3Event, token: string, maxAge: number = SESSION_SECONDS) {
  setCookie(event, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge,
  })
}

export function clearSessionCookie(event: H3Event) {
  deleteCookie(event, SESSION_COOKIE, { httpOnly: true, secure: true, sameSite: 'lax', path: '/' })
}

/** Stores a new session and returns the cookie value. */
export async function startSession(
  db: D1Database,
  config: AuthConfig,
  input: { claims: IdClaims; roles: P4Role[]; refreshToken: string; now: number },
): Promise<string> {
  const token = randomToken()
  const { claims, roles, now } = input
  // A passkey sign-in is itself a fresh check.
  const reassertedAt = claims.amr.includes('hwk') ? claims.authTime : null
  await db
    .prepare(
      `INSERT INTO sessions (id_hash, subject, address, display_name, roles, amr, auth_time,
         reasserted_at, refresh_ciphertext, checked_at, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      await sha256Hex(token),
      subjectId(claims.sub),
      claims.email,
      claims.name,
      JSON.stringify(roles),
      JSON.stringify(claims.amr),
      claims.authTime,
      reassertedAt,
      await seal(config.secret, 'refresh-token', input.refreshToken),
      now,
      now,
      now + SESSION_SECONDS,
    )
    .run()
  return token
}

/**
 * Stores a new platform session and returns the cookie value. Nothing about
 * the person is stored here.
 *
 * - After a passkey sign-in (the default), the sign-in is itself a fresh
 *   check, so `reasserted_at` is set too.
 * - After an email link (own-email helpers only, ADR-0016), `amr` is
 *   `["email"]` and `reasserted_at` stays empty: a link is never a fresh
 *   passkey check, so it can't pass a step-up.
 */
export async function startPersonSession(
  db: D1Database,
  input: {
    personId: string
    kind: 'managed' | 'own_email'
    now: number
    method?: 'passkey' | 'email_link'
  },
): Promise<{ token: string; maxAge: number }> {
  const token = randomToken()
  const maxAge = sessionSecondsFor(input.kind)
  const byLink = input.method === 'email_link'
  await db
    .prepare(
      `INSERT INTO sessions (id_hash, subject, person_id, amr, auth_time, reasserted_at,
         checked_at, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      await sha256Hex(token),
      `${PERSON_SUBJECT}${input.personId}`,
      input.personId,
      byLink ? '["email"]' : '["hwk","user"]',
      input.now,
      byLink ? null : input.now,
      input.now,
      input.now,
      input.now + maxAge,
    )
    .run()
  return { token, maxAge }
}

/** Records a passed platform passkey re-check on the person's own session. */
export async function recordPersonReassertion(
  db: D1Database,
  session: Pick<Session, 'idHash' | 'personId'>,
  now: number,
): Promise<boolean> {
  if (!session.personId) return false
  const result = await db
    .prepare(
      `UPDATE sessions SET reasserted_at = ?, auth_time = ?
       WHERE id_hash = ? AND person_id = ? AND expires_at > ?`,
    )
    .bind(now, now, session.idHash, session.personId, now)
    .run()
  return result.meta.changes === 1
}

/** Records a passed passkey re-check on the session, with its new refresh token. */
export async function recordReassertion(
  db: D1Database,
  config: AuthConfig,
  session: Session,
  input: { claims: IdClaims; roles: P4Role[]; refreshToken: string; now: number },
): Promise<string | null> {
  const old = await db
    .prepare('SELECT refresh_ciphertext FROM sessions WHERE id_hash = ?')
    .bind(session.idHash)
    .first<{ refresh_ciphertext: string }>()
  const result = await db
    .prepare(
      `UPDATE sessions SET reasserted_at = ?, auth_time = ?, amr = ?, roles = ?, display_name = ?,
         refresh_ciphertext = ?, checked_at = ?
       WHERE id_hash = ? AND subject = ?`,
    )
    .bind(
      input.claims.authTime,
      input.claims.authTime,
      JSON.stringify(input.claims.amr),
      JSON.stringify(input.roles),
      input.claims.name,
      await seal(config.secret, 'refresh-token', input.refreshToken),
      input.now,
      session.idHash,
      session.subject,
    )
    .run()
  return result.meta.changes === 1 ? (old?.refresh_ciphertext ?? null) : null
}

async function readRow(db: D1Database, idHash: string, now: number): Promise<SessionRow | null> {
  return db
    .prepare('SELECT * FROM sessions WHERE id_hash = ? AND expires_at > ?')
    .bind(idHash, now)
    .first<SessionRow>()
}

async function deleteRow(db: D1Database, idHash: string) {
  await db.prepare('DELETE FROM sessions WHERE id_hash = ?').bind(idHash).run()
}

/** The provider could not be reached; the session is kept and checked again next time. */
export class ProviderUnavailable extends Error {
  constructor() {
    super('auth_provider_unavailable')
  }
}

/**
 * The session behind a cookie value, re-checked with the provider when due.
 * Returns null when there is none or the provider has said no.
 */
export async function loadSession(
  db: D1Database,
  config: AuthConfig | null,
  token: string | undefined,
  now: number = Math.floor(Date.now() / 1000),
): Promise<Session | null> {
  if (!token || token.length > 100) return null
  const idHash = await sha256Hex(token)
  const row = await readRow(db, idHash, now)
  if (!row) return null
  // A platform session: the caller checks the person and their roles on every request.
  if (row.person_id !== null) return toSession(row)
  // A mail session can't be used where mail sign-in isn't set up (fail closed).
  if (!config) throw new ProviderUnavailable()
  if (now - row.checked_at < RECHECK_SECONDS) return toSession(row)

  // Claim the re-check. If another request claimed it first, carry on with
  // what that request will have confirmed or is confirming now.
  const claim = await db
    .prepare('UPDATE sessions SET checked_at = ? WHERE id_hash = ? AND checked_at = ?')
    .bind(now, idHash, row.checked_at)
    .run()
  if (claim.meta.changes !== 1) {
    const current = await readRow(db, idHash, now)
    return current ? toSession(current) : null
  }

  const refreshToken = await unseal<string>(config.secret, 'refresh-token', row.refresh_ciphertext)
  if (!refreshToken) {
    await deleteRow(db, idHash)
    return null
  }
  try {
    const tokens = await refreshTokens(config, refreshToken)
    const claims = await verifyIdToken(config, tokens.idToken, { nonce: null, now })
    const verdict = admissible(config, claims)
    if (subjectId(claims.sub) !== row.subject || !verdict.ok) {
      await deleteRow(db, idHash)
      await revokeToken(config, tokens.refreshToken)
      return null
    }
    await db
      .prepare(
        `UPDATE sessions SET roles = ?, address = ?, display_name = ?, refresh_ciphertext = ?
         WHERE id_hash = ?`,
      )
      .bind(
        JSON.stringify(verdict.roles),
        claims.email,
        claims.name,
        await seal(config.secret, 'refresh-token', tokens.refreshToken),
        idHash,
      )
      .run()
    return toSession({
      ...row,
      roles: JSON.stringify(verdict.roles),
      address: claims.email,
      display_name: claims.name,
      checked_at: now,
    })
  } catch (error) {
    if (error instanceof ProviderRefused) {
      await deleteRow(db, idHash)
      return null
    }
    // Let the next request try again rather than wait 15 minutes.
    await db
      .prepare('UPDATE sessions SET checked_at = ? WHERE id_hash = ? AND checked_at = ?')
      .bind(row.checked_at, idHash, now)
      .run()
    throw new ProviderUnavailable()
  }
}

/** Ends a session here and its refresh token at the provider. */
export async function endSession(db: D1Database, config: AuthConfig | null, token: string) {
  if (token.length > 100) return
  const idHash = await sha256Hex(token)
  const row = await db
    .prepare('DELETE FROM sessions WHERE id_hash = ? RETURNING refresh_ciphertext')
    .bind(idHash)
    .first<{ refresh_ciphertext: string | null }>()
  if (row?.refresh_ciphertext && config) {
    const refreshToken = await unseal<string>(
      config.secret,
      'refresh-token',
      row.refresh_ciphertext,
    )
    if (refreshToken) await revokeToken(config, refreshToken)
  }
}

export function sessionToken(event: H3Event): string | undefined {
  return getCookie(event, SESSION_COOKIE)
}
