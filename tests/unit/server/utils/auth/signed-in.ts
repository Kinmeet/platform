// Helpers for tests: made-up sign-in settings and sessions. Nothing here is
// a real address, provider or secret.
import type { D1Database } from '@cloudflare/workers-types'
import { p4Roles, type P4Role } from '../../../../../shared/privacy/roles'
import { seal, sha256Hex } from '../../../../../server/utils/auth/crypto'
import { SESSION_COOKIE, SESSION_SECONDS } from '../../../../../server/utils/auth/sessions'

export const ISSUER = 'https://mail.example.org'
export const CLIENT_ID = 'test-client'
export const AUTH_SECRET = 'test-auth-secret-made-up-for-tests-only-0123456789'

export const AUTH_ENV = {
  OIDC_ISSUER: ISSUER,
  OIDC_CLIENT_ID: CLIENT_ID,
  OIDC_CLIENT_SECRET: 'test-client-secret',
  OIDC_ADDRESS_DOMAIN: 'example.org',
  AUTH_SECRET,
}

export const TEST_SUBJECT = 'usr_testorganiser'
export const TEST_ACTOR = `mail:${TEST_SUBJECT}`

/**
 * Stores a session as if the person had just signed in, and returns the
 * cookie value. By default they hold every P4 role (as the founder does
 * before trustees exist) and confirmed with a passkey just now.
 */
export async function signedIn(
  db: D1Database,
  {
    roles = [...p4Roles],
    fresh = true,
    subject = TEST_SUBJECT,
    now = Math.floor(Date.now() / 1000),
    checkedAt = now,
    refreshToken = 'mfrt_test_refresh_token',
  }: {
    roles?: P4Role[]
    fresh?: boolean
    subject?: string
    now?: number
    checkedAt?: number
    refreshToken?: string
  } = {},
): Promise<string> {
  const token = crypto.randomUUID() + crypto.randomUUID()
  await db
    .prepare(
      `INSERT INTO sessions (id_hash, subject, address, display_name, roles, amr, auth_time,
         reasserted_at, refresh_ciphertext, checked_at, created_at, expires_at)
       VALUES (?, ?, 'test.organiser@example.org', 'Test Organiser', ?, '["hwk","user"]', ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      await sha256Hex(token),
      `mail:${subject}`,
      JSON.stringify(roles),
      now,
      fresh ? now : null,
      await seal(AUTH_SECRET, 'refresh-token', refreshToken),
      checkedAt,
      now,
      now + SESSION_SECONDS,
    )
    .run()
  return token
}

export const cookie = (token: string) => `${SESSION_COOKIE}=${token}`
