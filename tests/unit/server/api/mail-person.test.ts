import { env } from 'cloudflare:test'
import { createApp, createRouter, toWebHandler } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import signInHandler from '../../../../server/api/auth/sign-in.get'
import callbackHandler from '../../../../server/api/auth/callback.get'
import { clearOidcCaches } from '../../../../server/utils/auth/oidc'
import { FLOW_COOKIE } from '../../../../server/utils/auth/flow'
import { copiedFromMail } from '../../../../server/utils/auth/mail-person'
import { identityStoreFromEnv, type IdentityStore } from '../../../../server/identity/store'
import { findPersonByOidcSub, invitePerson, readPerson } from '../../../../server/identity/people'
import { p4Roles } from '../../../../shared/privacy/roles'
import { baseClaims, fakeProvider, type FakeProvider } from '../utils/auth/fake-provider'
import { AUTH_ENV } from '../utils/auth/signed-in'

// A Kinmeet mail sign-in keeps a People record in step (the founder, 17 December 2026): it makes
// or links the person, and copies the mail roles the platform may copy. Made-up data only.
const ORIGIN = 'https://kinmeet-staging.kinmeet.workers.dev'
const SUB = 'usr_testorganiser'
const TEST_DATA_KEY = `v1.${btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))}`
const TEST_BLIND_INDEX_KEY = 'made-up blind index key for tests, 32 chars or more'

let provider: FakeProvider
let store: IdentityStore

beforeEach(async () => {
  clearOidcCaches()
  provider = await fakeProvider()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const built = await identityStoreFromEnv({
    DB: env.DB,
    DATA_KEY: TEST_DATA_KEY,
    BLIND_INDEX_KEY: TEST_BLIND_INDEX_KEY,
  })
  if (!built) throw new Error('test keys refused')
  store = built
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions'),
    env.DB.prepare('DELETE FROM passkeys'),
    env.DB.prepare('DELETE FROM role_assignments'),
    env.DB.prepare('DELETE FROM group_members'),
    env.DB.prepare('DELETE FROM people'),
  ])
})

afterEach(() => vi.restoreAllMocks())

function app() {
  const router = createRouter()
  router.get('/api/auth/sign-in', signInHandler)
  router.get('/api/auth/callback', callbackHandler)
  const instance = createApp()
  instance.use(router)
  return toWebHandler(instance)
}

function request(path: string, cookies: string[], extraEnv: Record<string, unknown> = {}) {
  const headers: Record<string, string> = cookies.length ? { Cookie: cookies.join('; ') } : {}
  return app()(new Request(`${ORIGIN}${path}`, { headers, redirect: 'manual' }), {
    cloudflare: {
      env: {
        DB: env.DB,
        SITE_ORIGIN: ORIGIN,
        KINMEET_ENV: 'staging',
        DATA_KEY: TEST_DATA_KEY,
        BLIND_INDEX_KEY: TEST_BLIND_INDEX_KEY,
        ...AUTH_ENV,
        ...extraEnv,
      },
    },
  })
}

/** A whole mail sign-in round trip, as the provider would answer it. */
async function signIn(
  claims: Record<string, unknown> = {},
  extraEnv: Record<string, unknown> = {},
) {
  const started = await request('/api/auth/sign-in?next=/admin', [], extraEnv)
  const location = new URL(started.headers.get('Location')!)
  const flow = started.headers
    .getSetCookie()
    .map((line) => line.split(';')[0]!)
    .find((pair) => pair.startsWith(`${FLOW_COOKIE}=`))!
  provider.claims = baseClaims({ nonce: location.searchParams.get('nonce'), ...claims })
  const query = new URLSearchParams({
    code: 'test-code',
    state: location.searchParams.get('state')!,
  })
  return request(`/api/auth/callback?${query}`, [flow], extraEnv)
}

async function rolesOf(personId: string): Promise<string[]> {
  const { results } = await env.DB.prepare(
    'SELECT role FROM role_assignments WHERE person_id = ? ORDER BY role',
  )
    .bind(personId)
    .all<{ role: string }>()
  return results.map((row) => row.role)
}

async function auditFor(targetIds: string[]): Promise<{ action: string; actor: string }[]> {
  const marks = targetIds.map(() => '?').join(', ')
  const { results } = await env.DB.prepare(
    `SELECT action, actor FROM audit_log WHERE target_id IN (${marks}) ORDER BY action`,
  )
    .bind(...targetIds)
    .all<{ action: string; actor: string }>()
  return results
}

async function peopleCount(): Promise<number> {
  return (await env.DB.prepare('SELECT COUNT(*) AS n FROM people').first<{ n: number }>())!.n
}

describe('a Kinmeet mail sign-in keeps a People record', () => {
  it('makes a linked, active managed account the first time, with the roles it may copy', async () => {
    const response = await signIn({
      roles: ['central_team', 'developer', 'chair', 'safeguarding_lead'],
    })
    expect(response.headers.get('Location')).toBe('/admin')

    const person = (await findPersonByOidcSub(store, SUB))!
    expect(person.kind).toBe('managed')
    expect(person.status).toBe('active')
    expect(person.mailboxLocal).toBe('test.organiser')
    const open = await readPerson(store, person)
    expect(open.callName).toBe('Test Organiser')
    expect(open.loginEmail).toBe('test.organiser@example.org')

    // Board-approved and two-person roles are granted on the platform, never copied.
    expect(await rolesOf(person.id)).toEqual(['central_team', 'developer'])

    const { results } = await env.DB.prepare('SELECT id FROM role_assignments WHERE person_id = ?')
      .bind(person.id)
      .all<{ id: string }>()
    const audit = await auditFor([person.id, ...results.map((row) => row.id)])
    expect(audit).toEqual([
      { action: 'grant_role', actor: `mail:${SUB}` },
      { action: 'grant_role', actor: `mail:${SUB}` },
      { action: 'invite_person', actor: `mail:${SUB}` },
    ])
  })

  it('makes nobody twice, and copies a role mail adds later', async () => {
    await signIn({ roles: ['central_team'] })
    await signIn({ roles: ['central_team'] })
    expect(await peopleCount()).toBe(1)
    const person = (await findPersonByOidcSub(store, SUB))!
    expect(await rolesOf(person.id)).toEqual(['central_team'])

    await signIn({ roles: ['central_team', 'developer'] })
    expect(await rolesOf(person.id)).toEqual(['central_team', 'developer'])
  })

  it('links the managed account someone already added for that address', async () => {
    const id = await invitePerson(
      store,
      {
        kind: 'managed',
        callName: 'Test Organiser',
        mailbox: 'test.organiser',
        domain: 'example.org',
      },
      'person:test-secretary',
    )
    await signIn({ roles: ['central_team'] })
    expect(await peopleCount()).toBe(1)
    const person = (await findPersonByOidcSub(store, SUB))!
    expect(person.id).toBe(id)
    expect(person.status).toBe('active')
    const audit = await auditFor([id])
    expect(audit).toContainEqual({ action: 'link_mail_account', actor: `mail:${SUB}` })
  })

  it('leaves an own-email account with the same address alone', async () => {
    const id = await invitePerson(
      store,
      { kind: 'own_email', callName: 'Test Helper', address: 'test.organiser@example.org' },
      'person:test-secretary',
    )
    const response = await signIn({ roles: ['central_team'] })
    expect(response.headers.get('Location')).toBe('/admin')
    expect(await peopleCount()).toBe(1)
    expect(await findPersonByOidcSub(store, SUB)).toBeNull()
    expect(await rolesOf(id)).toEqual([])
  })

  it('leaves an account linked to another mail account alone', async () => {
    await signIn({ sub: 'usr_someoneelse', roles: ['central_team'] })
    const response = await signIn({ roles: ['central_team'] })
    expect(response.headers.get('Location')).toBe('/admin')
    expect(await peopleCount()).toBe(1)
    expect(await findPersonByOidcSub(store, SUB)).toBeNull()
  })

  it('copies no roles once the person has a platform passkey', async () => {
    await signIn({ roles: ['central_team'] })
    const person = (await findPersonByOidcSub(store, SUB))!
    await env.DB.prepare(
      `INSERT INTO passkeys (id, person_id, credential_id, public_key, device_type, backed_up,
         created_at)
       VALUES ('pk-test-0001', ?, 'made-up-credential-id', 'made-up-public-key', 'multiDevice', 1, ?)`,
    )
      .bind(person.id, Math.floor(Date.now() / 1000))
      .run()
    await signIn({ roles: ['central_team', 'developer'] })
    expect(await rolesOf(person.id)).toEqual(['central_team'])
  })

  it('still signs in when the identity keys are missing', async () => {
    const response = await signIn({ roles: ['central_team'] }, { DATA_KEY: undefined })
    expect(response.headers.get('Location')).toBe('/admin')
    expect(await peopleCount()).toBe(0)
  })

  it('copies only roles that need no second person, board approval or local group', () => {
    expect(p4Roles.filter(copiedFromMail)).toEqual(['central_team', 'developer'])
  })
})
