import type { P4Role } from '../../../../shared/privacy/roles'
import { env } from 'cloudflare:test'
import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types'
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/server'
import { createApp, createRouter, defineEventHandler, toWebHandler, type EventHandler } from 'h3'
import { lookUpActor } from '../../../../server/utils/admin/guard'
import { authConfig } from '../../../../server/utils/auth/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import adminSignIn from '../../../../server/middleware/10.admin-sign-in'
import meHandler from '../../../../server/api/admin/me.get'
import mailSignIn from '../../../../server/api/auth/sign-in.get'
import signOut from '../../../../server/api/auth/sign-out.post'
import signInStart from '../../../../server/api/auth/passkey/sign-in/start.post'
import signInFinish from '../../../../server/api/auth/passkey/sign-in/finish.post'
import stepUpStart from '../../../../server/api/auth/passkey/step-up/start.post'
import stepUpFinish from '../../../../server/api/auth/passkey/step-up/finish.post'
import enrolCheck from '../../../../server/api/auth/passkey/enrol/check.post'
import enrolStart from '../../../../server/api/auth/passkey/enrol/start.post'
import enrolFinish from '../../../../server/api/auth/passkey/enrol/finish.post'
import switchStart from '../../../../server/api/auth/passkey/switch-over/start.post'
import switchFinish from '../../../../server/api/auth/passkey/switch-over/finish.post'
import { PREVIEW_RP_ID, type PasskeyConfig } from '../../../../server/identity/passkeys/config'
import { issueEnrolmentLink } from '../../../../server/identity/passkeys/enrolment'
import {
  enrolPasskey,
  listPasskeys,
  registrationOptions,
} from '../../../../server/identity/passkeys/passkeys'
import {
  closePerson,
  invitePerson,
  linkMailAccountStatement,
  suspendPerson,
} from '../../../../server/identity/people'
import { linkAuditEntry } from '../../../../server/utils/admin/people'
import { endRole, grantRoleToPerson } from '../../../../server/identity/roles'
import { endSessionsFor } from '../../../../server/identity/sessions'
import { identityStoreFromEnv, type IdentityStore } from '../../../../server/identity/store'
import {
  OWN_EMAIL_SESSION_SECONDS,
  SESSION_COOKIE,
  SESSION_SECONDS,
  recordPersonReassertion,
  sessionSecondsFor,
  startPersonSession,
} from '../../../../server/utils/auth/sessions'
import { sha256Hex } from '../../../../server/utils/auth/crypto'
import { CEREMONY_COOKIE } from '../../../../server/identity/passkeys/ceremonies'
import { deleteExpiredRows } from '../../../../server/utils/db/deletion'
import { SoftAuthenticator } from '../../helpers/soft-authenticator'
import { AUTH_ENV, cookie, signedIn } from '../utils/auth/signed-in'

// Passkey sign-in, the re-check, enrolment links and the switch-over
// enrolment (#232, ADR-0016 step 2b), through the real routes and a made-up
// authenticator. Made-up people, addresses and keys only.
const ORIGIN = 'https://preview.kinmeet.org.uk'
const CONFIG: PasskeyConfig = { rpID: PREVIEW_RP_ID, rpName: 'Kinmeet', origin: ORIGIN }
const ACTOR = 'person:test-secretary'
const MAIL_SUB = 'usr_testswitchover'

// Made-up standard-tier keys (ADR-0015), fresh for this run only.
const TEST_DATA_KEY = `v1.${btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))}`
const TEST_BLIND_INDEX_KEY = 'made-up blind index key for tests, 32 chars or more'

let store: IdentityStore
let allowRate = true
const limiter = { limit: async () => ({ success: allowRate }) }

const now = () => Math.floor(Date.now() / 1000)

beforeEach(async () => {
  allowRate = true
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
    env.DB.prepare('DELETE FROM enrolment_links'),
    env.DB.prepare('DELETE FROM webauthn_ceremonies'),
    env.DB.prepare('DELETE FROM passkeys'),
    env.DB.prepare('DELETE FROM role_assignments'),
    env.DB.prepare('DELETE FROM group_members'),
    env.DB.prepare('DELETE FROM people'),
  ])
})

afterEach(() => vi.restoreAllMocks())

function app() {
  const router = createRouter()
  const routes: [string, string, EventHandler][] = [
    ['get', '/api/admin/me', meHandler],
    ['get', '/api/auth/sign-in', mailSignIn],
    ['post', '/api/auth/sign-out', signOut],
    ['post', '/api/auth/passkey/sign-in/start', signInStart],
    ['post', '/api/auth/passkey/sign-in/finish', signInFinish],
    ['post', '/api/auth/passkey/step-up/start', stepUpStart],
    ['post', '/api/auth/passkey/step-up/finish', stepUpFinish],
    ['post', '/api/auth/passkey/enrol/check', enrolCheck],
    ['post', '/api/auth/passkey/enrol/start', enrolStart],
    ['post', '/api/auth/passkey/enrol/finish', enrolFinish],
    ['post', '/api/auth/passkey/switch-over/start', switchStart],
    ['post', '/api/auth/passkey/switch-over/finish', switchFinish],
  ]
  for (const [method, path, handler] of routes)
    (router[method as 'get'] as (path: string, handler: EventHandler) => void)(path, handler)
  const instance = createApp()
  instance.use(adminSignIn)
  instance.use(router)
  return toWebHandler(instance)
}

function routeEnv(extra: Record<string, unknown> = {}) {
  return {
    DB: env.DB,
    SITE_ORIGIN: ORIGIN,
    KINMEET_ENV: 'staging',
    DATA_KEY: TEST_DATA_KEY,
    BLIND_INDEX_KEY: TEST_BLIND_INDEX_KEY,
    RATE_LIMIT_HMAC_KEY: 'made-up rate limit key for tests only',
    FORM_RATE_LIMITER: limiter,
    FORM_GLOBAL_RATE_LIMITER: limiter,
    ...AUTH_ENV,
    ...extra,
  }
}

async function call(
  path: string,
  {
    body,
    cookies = [],
    origin = ORIGIN,
    method = body === undefined ? 'GET' : 'POST',
    extraEnv = {},
  }: {
    body?: unknown
    cookies?: string[]
    origin?: string
    method?: string
    extraEnv?: Record<string, unknown>
  } = {},
) {
  const headers: Record<string, string> = {}
  if (cookies.length) headers.Cookie = cookies.join('; ')
  if (method !== 'GET') {
    headers.Origin = origin
    headers['Content-Type'] = 'application/json'
  }
  return app()(
    new Request(`${ORIGIN}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
    }),
    { cloudflare: { env: routeEnv(extraEnv) } },
  )
}

function setCookie(response: Response, name: string): { value: string; line: string } | null {
  for (const line of response.headers.getSetCookie()) {
    const [pair] = line.split(';')
    const [key, ...rest] = pair!.split('=')
    if (key === name && rest.join('=') !== '') return { value: rest.join('='), line }
  }
  return null
}

async function managed(mailbox: string, roles: string[] = ['secretary'], oidcSub?: string) {
  const id = await invitePerson(
    store,
    { kind: 'managed', callName: 'Sample Person', mailbox, domain: 'example.org', oidcSub },
    ACTOR,
  )
  for (const role of roles) await grantRoleToPerson(store, id, { role }, ACTOR, now() - 60)
  return id
}

/** Enrols a made-up passkey straight through the identity module. */
async function enrolDirect(personId: string) {
  const authenticator = new SoftAuthenticator(CONFIG)
  const options = await registrationOptions(store, CONFIG, {
    id: personId,
    userName: 'sample@example.org',
    displayName: 'Sample Person',
  })
  await enrolPasskey(store, CONFIG, {
    personId,
    challenge: options.challenge,
    response: await authenticator.register(options),
    now: now(),
  })
  return authenticator
}

/**
 * Signs in through the routes; returns the finish response and the ceremony
 * cookie used. `beforeFinish` runs between the start and the finish.
 */
async function signIn(
  authenticator: SoftAuthenticator,
  cookies: string[] = [],
  beforeFinish: () => void | Promise<void> = () => {},
) {
  const start = await call('/api/auth/passkey/sign-in/start', { body: {}, cookies })
  expect(start.status).toBe(200)
  const { options } = (await start.json()) as { options: PublicKeyCredentialRequestOptionsJSON }
  const ceremony = setCookie(start, CEREMONY_COOKIE)!
  const response = await authenticator.signIn(options)
  await beforeFinish()
  const body = { response, next: '/admin/forms' }
  const finish = await call('/api/auth/passkey/sign-in/finish', {
    body,
    cookies: [...cookies, `${CEREMONY_COOKIE}=${ceremony.value}`],
  })
  return { finish, ceremony: ceremony.value, body }
}

async function sessionRows() {
  const { results } = await env.DB.prepare('SELECT * FROM sessions').all<Record<string, unknown>>()
  return results
}

describe('starting a passkey ceremony', () => {
  it('sets a short, strict, HttpOnly ceremony cookie and keeps only its hash', async () => {
    const start = await call('/api/auth/passkey/sign-in/start', { body: {} })
    expect(start.status).toBe(200)
    const { line, value } = setCookie(start, CEREMONY_COOKIE)!
    expect(line).toMatch(/HttpOnly/i)
    expect(line).toMatch(/Secure/i)
    expect(line).toMatch(/SameSite=Strict/i)
    expect(line).toMatch(/Path=\//)
    expect(line).toMatch(/Max-Age=600/)
    const row = await env.DB.prepare('SELECT binding_hash FROM webauthn_ceremonies').first<{
      binding_hash: string
    }>()
    expect(row?.binding_hash).not.toBe(value)
  })

  it('refuses another origin, and a body that is not JSON', async () => {
    const other = await call('/api/auth/passkey/sign-in/start', {
      body: {},
      origin: 'https://example.com',
    })
    expect(other.status).toBe(403)
    const bad = await app()(
      new Request(`${ORIGIN}/api/auth/passkey/sign-in/start`, {
        method: 'POST',
        headers: { Origin: ORIGIN, 'Content-Type': 'text/plain' },
        body: '{}',
      }),
      { cloudflare: { env: routeEnv() } },
    )
    expect(bad.status).toBe(403)
    const extra = await call('/api/auth/passkey/sign-in/start', { body: { extra: 1 } })
    expect(extra.status).toBe(400)
    expect(await extra.json()).toEqual({ ok: false, error: 'bad_request' })
  })

  it('answers 503 where passkeys are not set up for the address or the keys are missing', async () => {
    const live = await call('/api/auth/passkey/sign-in/start', {
      body: {},
      extraEnv: { KINMEET_ENV: 'live' },
    })
    expect(live.status).toBe(503)
    const noKeys = await call('/api/auth/passkey/sign-in/start', {
      body: {},
      extraEnv: { DATA_KEY: undefined },
    })
    expect(noKeys.status).toBe(503)
    expect(await noKeys.json()).toEqual({ ok: false, error: 'unavailable' })
  })
})

describe('signing in with a passkey', () => {
  it('starts a 12-hour platform session that holds nothing about the person in clear', async () => {
    const id = await managed('sample.one')
    const { finish } = await signIn(await enrolDirect(id))
    expect(finish.status).toBe(200)
    expect(await finish.json()).toEqual({ ok: true, next: '/admin/forms', notice: null })
    const session = setCookie(finish, SESSION_COOKIE)!
    expect(session.line).toMatch(/HttpOnly/i)
    expect(session.line).toMatch(new RegExp(`Max-Age=${SESSION_SECONDS}`))

    const rows = await sessionRows()
    expect(rows).toHaveLength(1)
    const row = rows[0]!
    expect(row.subject).toBe(`person:${id}`)
    expect(row.person_id).toBe(id)
    expect(row.address).toBeNull()
    expect(row.display_name).toBeNull()
    expect(row.roles).toBeNull()
    expect(row.refresh_ciphertext).toBeNull()
    expect(row.id_hash).not.toBe(session.value)
    expect(Number(row.expires_at) - Number(row.created_at)).toBe(SESSION_SECONDS)
    expect(JSON.stringify(row)).not.toMatch(/sample|example\.org/i)

    // The actor is built from people and role_assignments, and opened only to show them.
    const me = await call('/api/admin/me', { cookies: [cookie(session.value)] })
    expect(me.status).toBe(200)
    expect(await me.json()).toMatchObject({
      name: 'Sample Person',
      address: 'sample.one@example.org',
      roles: ['secretary'],
      fresh: true,
    })
    // Their invitation became an active account.
    const person = await env.DB.prepare('SELECT status FROM people WHERE id = ?')
      .bind(id)
      .first<{ status: string }>()
    expect(person?.status).toBe('active')
  })

  it('gives own-email helpers 7 days and managed accounts 12 hours', () => {
    expect(sessionSecondsFor('managed')).toBe(12 * 60 * 60)
    expect(sessionSecondsFor('own_email')).toBe(7 * 24 * 60 * 60)
    expect(OWN_EMAIL_SESSION_SECONDS).toBe(7 * 24 * 60 * 60)
  })

  it('refuses a suspended person, and starts no session', async () => {
    const id = await managed('sample.two')
    const authenticator = await enrolDirect(id)
    await suspendPerson(store, id)
    const { finish } = await signIn(authenticator)
    expect(finish.status).toBe(403)
    expect(await finish.json()).toEqual({ ok: false, error: 'cannot_sign_in' })
    expect(setCookie(finish, SESSION_COOKIE)).toBeNull()
    expect(await sessionRows()).toHaveLength(0)
  })

  it('refuses someone with no role at all', async () => {
    const id = await managed('sample.three', [])
    const { finish } = await signIn(await enrolDirect(id))
    expect(finish.status).toBe(403)
    expect(await finish.json()).toEqual({ ok: false, error: 'no_role' })
    expect(await sessionRows()).toHaveLength(0)
  })

  it("refusing someone with no role ends and clears the browser's earlier session", async () => {
    const earlier = setCookie(
      (await signIn(await enrolDirect(await managed('sample.threeb')))).finish,
      SESSION_COOKIE,
    )!.value
    const roleless = await enrolDirect(await managed('sample.threec', []))
    const { finish } = await signIn(roleless, [cookie(earlier)])
    expect(finish.status).toBe(403)
    expect(await finish.json()).toEqual({ ok: false, error: 'no_role' })
    const cleared = finish.headers
      .getSetCookie()
      .find((line) => line.startsWith(`${SESSION_COOKIE}=;`))
    expect(cleared).toMatch(/Max-Age=0/i)
    expect(await sessionRows()).toHaveLength(0)
  })

  it('refuses a replayed answer: the ceremony can be finished only once', async () => {
    const id = await managed('sample.four')
    const { finish, ceremony, body } = await signIn(await enrolDirect(id))
    expect(finish.status).toBe(200)
    const replay = await call('/api/auth/passkey/sign-in/finish', {
      body,
      cookies: [`${CEREMONY_COOKIE}=${ceremony}`],
    })
    expect(replay.status).toBe(400)
    expect(await replay.json()).toEqual({ ok: false, error: 'expired' })
    // And without the ceremony cookie at all.
    const none = await call('/api/auth/passkey/sign-in/finish', { body })
    expect(none.status).toBe(400)
    expect(await sessionRows()).toHaveLength(1)
  })

  it('refuses a passkey nobody enrolled', async () => {
    await managed('sample.five')
    const stranger = new SoftAuthenticator(CONFIG)
    await stranger.register(
      await registrationOptions(store, CONFIG, {
        id: 'not-a-person',
        userName: 'nobody@example.org',
        displayName: 'Nobody',
      }),
    )
    const { finish } = await signIn(stranger)
    expect(finish.status).toBe(400)
    expect(await finish.json()).toEqual({ ok: false, error: 'passkey_refused' })
  })

  it('is rate limited, with no binding added', async () => {
    const id = await managed('sample.six')
    const authenticator = await enrolDirect(id)
    const { finish } = await signIn(authenticator, [], () => {
      allowRate = false
    })
    expect(finish.status).toBe(429)
    expect(await finish.json()).toEqual({ ok: false, error: 'rate_limited' })
  })

  it('rate limits the start too, before any ceremony row is stored', async () => {
    allowRate = false
    const start = await call('/api/auth/passkey/sign-in/start', { body: {} })
    expect(start.status).toBe(429)
    expect(await start.json()).toEqual({ ok: false, error: 'rate_limited' })
    expect(setCookie(start, CEREMONY_COOKIE)).toBeNull()
    const ceremonies = await env.DB.prepare('SELECT COUNT(*) AS n FROM webauthn_ceremonies').first<{
      n: number
    }>()
    expect(ceremonies?.n).toBe(0)
  })

  it("ends the browser's earlier session when it signs in again", async () => {
    const id = await managed('sample.sixb')
    const authenticator = await enrolDirect(id)
    const first = setCookie((await signIn(authenticator)).finish, SESSION_COOKIE)!.value
    const { finish } = await signIn(authenticator, [cookie(first)])
    expect(finish.status).toBe(200)
    const second = setCookie(finish, SESSION_COOKIE)!.value
    expect(second).not.toBe(first)
    expect(await sessionRows()).toHaveLength(1)
    expect((await call('/api/admin/me', { cookies: [cookie(first)] })).status).toBe(401)
    expect((await call('/api/admin/me', { cookies: [cookie(second)] })).status).toBe(200)
  })

  it('logs codes only, never anything about the person', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const id = await managed('sample.seven')
    const authenticator = await enrolDirect(id)
    await suspendPerson(store, id)
    await signIn(authenticator)
    const logged = errors.mock.calls.map((args) => args.join(' ')).join('\n')
    expect(logged).toContain('passkey_cannot_sign_in')
    expect(logged).not.toMatch(/sample|example\.org|Sample Person/)
  })
})

describe('ending platform sessions at once', () => {
  async function signedInPerson(mailbox: string, roles = ['secretary']) {
    const id = await managed(mailbox, roles)
    const { finish } = await signIn(await enrolDirect(id))
    return { id, token: setCookie(finish, SESSION_COOKIE)!.value }
  }

  it('suspending someone ends their sessions, and the next request is signed out', async () => {
    const { id, token } = await signedInPerson('sample.eight')
    expect((await call('/api/admin/me', { cookies: [cookie(token)] })).status).toBe(200)
    await suspendPerson(store, id)
    expect(await sessionRows()).toHaveLength(0)
    expect((await call('/api/admin/me', { cookies: [cookie(token)] })).status).toBe(401)
  })

  it('closing someone ends their sessions', async () => {
    const { id } = await signedInPerson('sample.nine')
    await closePerson(store, id)
    expect(await sessionRows()).toHaveLength(0)
  })

  it('a suspension that skips endSessionsFor still signs them out on the next request', async () => {
    const { id, token } = await signedInPerson('sample.ten')
    await env.DB.prepare("UPDATE people SET status = 'suspended' WHERE id = ?").bind(id).run()
    expect((await call('/api/admin/me', { cookies: [cookie(token)] })).status).toBe(401)
    expect(await sessionRows()).toHaveLength(0)
  })

  it('a role that ends takes effect on the next request, with no 15-minute lag', async () => {
    const { id, token } = await signedInPerson('sample.eleven', ['secretary', 'treasurer'])
    const me = async () =>
      (await (await call('/api/admin/me', { cookies: [cookie(token)] })).json()) as {
        roles: string[]
      }
    expect((await me()).roles).toEqual(expect.arrayContaining(['secretary', 'treasurer']))
    const row = await env.DB.prepare(
      "SELECT id FROM role_assignments WHERE person_id = ? AND role = 'treasurer'",
    )
      .bind(id)
      .first<{ id: string }>()
    await endRole(store, row!.id, ACTOR, now())
    expect((await me()).roles).toEqual(['secretary'])
  })

  it('endSessionsFor also ends a Kinmeet mail session matched by oidc_sub', async () => {
    const id = await managed('sample.twelve', ['secretary'], MAIL_SUB)
    await signedInPerson('sample.thirteen')
    await signedIn(env.DB, { subject: MAIL_SUB })
    expect(await sessionRows()).toHaveLength(2)
    expect(await endSessionsFor(store, id)).toBe(1)
    const left = await sessionRows()
    expect(left).toHaveLength(1)
    expect(left[0]!.subject).not.toBe(`mail:${MAIL_SUB}`)
  })

  it('the daily deletion job removes a platform session at the end of its 12 hours', async () => {
    await signedInPerson('sample.fifteenb')
    expect((await deleteExpiredRows(env.DB, now() + 60)).sessions).toBe(0)
    expect(await sessionRows()).toHaveLength(1)
    expect((await deleteExpiredRows(env.DB, now() + SESSION_SECONDS + 1)).sessions).toBe(1)
    expect(await sessionRows()).toHaveLength(0)
  })

  it('signing out deletes a platform session', async () => {
    const { token } = await signedInPerson('sample.fourteen')
    const out = await call('/api/auth/sign-out', { method: 'POST', cookies: [cookie(token)] })
    expect(out.status).toBe(200)
    expect(await sessionRows()).toHaveLength(0)
  })
})

describe('the actor knows the person behind either kind of session', () => {
  const whoIs = defineEventHandler(async (event) => {
    const found = await lookUpActor(event, {
      db: env.DB,
      config: authConfig(AUTH_ENV),
      store,
    })
    return found.status === 'ok'
      ? { status: 'ok', id: found.actor.id, personId: found.actor.personId }
      : { status: found.status }
  })
  const ask = (token: string) =>
    toWebHandler(createApp().use(whoIs))(
      new Request(`${ORIGIN}/who`, { headers: { Cookie: cookie(token) } }),
    ).then((r) => r.json())

  it('maps a platform session and a mail session matched by oidc_sub to one person', async () => {
    const id = await managed('sample.thirtyone', ['secretary'], MAIL_SUB)
    const { finish } = await signIn(await enrolDirect(id))
    const platform = setCookie(finish, SESSION_COOKIE)!.value
    const mail = await signedIn(env.DB, { subject: MAIL_SUB })
    expect(await ask(platform)).toEqual({ status: 'ok', id: `person:${id}`, personId: id })
    expect(await ask(mail)).toEqual({ status: 'ok', id: `mail:${MAIL_SUB}`, personId: id })
    // A mail session matched to nobody has no person id.
    expect(await ask(await signedIn(env.DB, { subject: 'usr_unmatched' }))).toMatchObject({
      personId: null,
    })
  })

  it('signs out a mail session whose matched person is suspended', async () => {
    const id = await managed('sample.thirtytwo', ['secretary'], MAIL_SUB)
    const mail = await signedIn(env.DB, { subject: MAIL_SUB })
    await env.DB.prepare("UPDATE people SET status = 'suspended' WHERE id = ?").bind(id).run()
    expect(await ask(mail)).toEqual({ status: 'signed_out' })
    expect(await sessionRows()).toHaveLength(0)
  })
})

describe('the passkey re-check (step-up)', () => {
  async function stepUp(authenticator: SoftAuthenticator, token: string) {
    const start = await call('/api/auth/passkey/step-up/start', {
      body: {},
      cookies: [cookie(token)],
    })
    expect(start.status).toBe(200)
    const { options } = (await start.json()) as { options: PublicKeyCredentialRequestOptionsJSON }
    const ceremony = setCookie(start, CEREMONY_COOKIE)!.value
    return call('/api/auth/passkey/step-up/finish', {
      body: { response: await authenticator.signIn(options), next: '/admin/forms' },
      cookies: [cookie(token), `${CEREMONY_COOKIE}=${ceremony}`],
    })
  }

  async function staleSession(mailbox: string) {
    const id = await managed(mailbox)
    const authenticator = await enrolDirect(id)
    const { finish } = await signIn(authenticator)
    const token = setCookie(finish, SESSION_COOKIE)!.value
    await env.DB.prepare('UPDATE sessions SET reasserted_at = ? WHERE person_id = ?')
      .bind(now() - 3600, id)
      .run()
    return { id, authenticator, token }
  }

  const reassertedAt = async (id: string) =>
    (await env.DB.prepare('SELECT reasserted_at FROM sessions WHERE person_id = ?')
      .bind(id)
      .first<{ reasserted_at: number }>())!.reasserted_at

  it('sets reasserted_at when the person confirms with their own passkey', async () => {
    const { id, authenticator, token } = await staleSession('sample.fifteen')
    const before = await reassertedAt(id)
    const response = await stepUp(authenticator, token)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, next: '/admin/forms' })
    expect(await reassertedAt(id)).toBeGreaterThan(before)
    const me = await call('/api/admin/me', { cookies: [cookie(token)] })
    expect(await me.json()).toMatchObject({ fresh: true })
  })

  it("refuses someone else's passkey, even a valid one", async () => {
    const { id, token } = await staleSession('sample.sixteen')
    const other = await enrolDirect(await managed('sample.seventeen'))
    const before = await reassertedAt(id)
    const response = await stepUp(other, token)
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ ok: false, error: 'passkey_refused' })
    expect(await reassertedAt(id)).toBe(before)
  })

  it('is only for platform sessions; a mail session confirms through mail', async () => {
    const token = await signedIn(env.DB)
    const start = await call('/api/auth/passkey/step-up/start', {
      body: {},
      cookies: [cookie(token)],
    })
    expect(start.status).toBe(403)
    expect(await start.json()).toEqual({ ok: false, error: 'not_a_passkey_session' })
    const signedOut = await call('/api/auth/passkey/step-up/start', { body: {} })
    expect(signedOut.status).toBe(401)
  })

  it('never records a re-check on a session that has already expired', async () => {
    const id = await managed('sample.eighteenb')
    const started = now() - SESSION_SECONDS - 60
    const { token } = await startPersonSession(env.DB, {
      personId: id,
      kind: 'managed',
      now: started,
    })
    const idHash = await sha256Hex(token)
    expect(await recordPersonReassertion(env.DB, { idHash, personId: id }, now())).toBe(false)
    expect(await reassertedAt(id)).toBe(started)
    // The same call on a live session does record it.
    await env.DB.prepare('UPDATE sessions SET expires_at = ? WHERE id_hash = ?')
      .bind(now() + 60, idHash)
      .run()
    expect(await recordPersonReassertion(env.DB, { idHash, personId: id }, now())).toBe(true)
    expect(await reassertedAt(id)).toBeGreaterThan(started)
  })

  it('CONFIRM_PATH sends a platform session to the passkey confirm page', async () => {
    const { token } = await staleSession('sample.eighteen')
    const response = await call('/api/auth/sign-in?confirm=1&next=%2Fadmin%2Fforms', {
      cookies: [cookie(token)],
    })
    expect(response.status).toBe(302)
    expect(response.headers.get('Location')).toBe('/passkey/confirm?next=%2Fadmin%2Fforms')
  })
})

describe('enrolling from an enrolment link', () => {
  async function enrolWithLink(
    token: string,
    {
      authenticator = new SoftAuthenticator(CONFIG),
      beforeFinish = () => {},
      finishEnv = {},
    }: {
      authenticator?: SoftAuthenticator
      beforeFinish?: () => void | Promise<void>
      finishEnv?: Record<string, unknown>
    } = {},
  ) {
    const start = await call('/api/auth/passkey/enrol/start', { body: { token } })
    if (start.status !== 200) return { start, finish: null, authenticator }
    const { options } = (await start.json()) as { options: PublicKeyCredentialCreationOptionsJSON }
    const ceremony = setCookie(start, CEREMONY_COOKIE)!.value
    const response = await authenticator.register(options)
    await beforeFinish()
    const finish = await call('/api/auth/passkey/enrol/finish', {
      body: { token, response },
      cookies: [`${CEREMONY_COOKIE}=${ceremony}`],
      extraEnv: finishEnv,
    })
    return { start, finish, authenticator }
  }

  /**
   * The database as the finish route sees it, except that the link is used
   * (as if by another tab) just as the new passkey is stored: after the
   * route has looked at the link, before it uses it.
   */
  function linkUsedWhilePasskeyIsStored(): D1Database {
    const useLink = () => env.DB.prepare('DELETE FROM enrolment_links').run()
    const delayed = (statement: D1PreparedStatement): D1PreparedStatement =>
      new Proxy(statement, {
        get(target, key) {
          if (key === 'bind') {
            return (...values: unknown[]) => delayed(target.bind(...values))
          }
          if (key === 'run' || key === 'all' || key === 'raw' || key === 'first') {
            return async (...args: unknown[]) => {
              await useLink()
              return (target[key] as (...a: unknown[]) => unknown).apply(target, args)
            }
          }
          const value = Reflect.get(target, key, target) as unknown
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    return new Proxy(env.DB, {
      get(target, key) {
        if (key === 'prepare') {
          return (query: string) => {
            const statement = target.prepare(query)
            return /^insert into "passkeys"/i.test(query) ? delayed(statement) : statement
          }
        }
        const value = Reflect.get(target, key, target) as unknown
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
  }

  it('enrols a first passkey, uses the link up, and the person can then sign in', async () => {
    const id = await managed('sample.nineteen')
    const link = await issueEnrolmentLink(store, {
      personId: id,
      kind: 'first',
      issuedBy: ACTOR,
      now: now(),
    })
    const { finish, authenticator } = await enrolWithLink(link.token)
    expect(finish!.status).toBe(200)
    expect(await finish!.json()).toEqual({ ok: true, kind: 'first' })
    expect(await listPasskeys(store, id)).toHaveLength(1)
    // Enrolling doesn't sign in; the person signs in with the new passkey.
    expect(setCookie(finish!, SESSION_COOKIE)).toBeNull()

    const again = await call('/api/auth/passkey/enrol/start', { body: { token: link.token } })
    expect(again.status).toBe(410)
    expect(await again.json()).toEqual({ ok: false, error: 'link_expired' })

    const { finish: signedInNow } = await signIn(authenticator)
    expect(signedInNow.status).toBe(200)
  })

  it('says an expired link has expired, so the page can say who to ask', async () => {
    const id = await managed('sample.twenty')
    const link = await issueEnrolmentLink(store, {
      personId: id,
      kind: 'first',
      issuedBy: ACTOR,
      now: now() - 2 * 24 * 60 * 60,
    })
    const { start } = await enrolWithLink(link.token)
    expect(start.status).toBe(410)
    expect(await start.json()).toEqual({ ok: false, error: 'link_expired' })
    const madeUp = await call('/api/auth/passkey/enrol/start', {
      body: { token: 'x'.repeat(43) },
    })
    expect(madeUp.status).toBe(410)
    expect(await listPasskeys(store, id)).toHaveLength(0)
  })

  it('a recovery link replaces every passkey, ends every session, and the person is told once', async () => {
    const id = await managed('sample.twentyone')
    const old = await enrolDirect(id)
    const { finish: before } = await signIn(old)
    const oldToken = setCookie(before, SESSION_COOKIE)!.value
    expect(await sessionRows()).toHaveLength(1)

    const link = await issueEnrolmentLink(store, {
      personId: id,
      kind: 'recovery',
      issuedBy: ACTOR,
      now: now(),
    })
    const { finish, authenticator } = await enrolWithLink(link.token)
    expect(finish!.status).toBe(200)
    expect(await finish!.json()).toEqual({ ok: true, kind: 'recovery' })
    expect(await listPasskeys(store, id)).toHaveLength(1)
    expect(await sessionRows()).toHaveLength(0)
    expect((await call('/api/admin/me', { cookies: [cookie(oldToken)] })).status).toBe(401)

    // The old passkey no longer works.
    expect((await signIn(old)).finish.status).toBe(400)

    const first = await signIn(authenticator)
    expect(await first.finish.json()).toEqual({
      ok: true,
      next: '/admin/forms',
      notice: 'recovered',
    })
    const second = await signIn(authenticator)
    expect(await second.finish.json()).toMatchObject({ ok: true, notice: null })
  })

  it('refuses a link used between the start and the finish, and stores no passkey', async () => {
    const id = await managed('sample.twentyoneb')
    const link = await issueEnrolmentLink(store, {
      personId: id,
      kind: 'first',
      issuedBy: ACTOR,
      now: now(),
    })
    const { finish } = await enrolWithLink(link.token, {
      beforeFinish: () => enrolWithLink(link.token).then(() => undefined),
    })
    // The other tab's enrolment used the link and stored its passkey.
    expect(await listPasskeys(store, id)).toHaveLength(1)
    const [kept] = await listPasskeys(store, id)
    expect(finish!.status).toBe(410)
    expect(await finish!.json()).toEqual({ ok: false, error: 'link_expired' })
    expect(await listPasskeys(store, id)).toEqual([kept])
  })

  it('removes the new passkey again if the link is used while it is being stored', async () => {
    const id = await managed('sample.twentyonec')
    const link = await issueEnrolmentLink(store, {
      personId: id,
      kind: 'first',
      issuedBy: ACTOR,
      now: now(),
    })
    const { finish } = await enrolWithLink(link.token, {
      finishEnv: { DB: linkUsedWhilePasskeyIsStored() },
    })
    expect(finish!.status).toBe(410)
    expect(await finish!.json()).toEqual({ ok: false, error: 'link_expired' })
    expect(await listPasskeys(store, id)).toHaveLength(0)
  })

  it('refuses a person suspended after the link was issued', async () => {
    const id = await managed('sample.twentytwo')
    const link = await issueEnrolmentLink(store, {
      personId: id,
      kind: 'first',
      issuedBy: ACTOR,
      now: now(),
    })
    await suspendPerson(store, id)
    const { start } = await enrolWithLink(link.token)
    expect(start.status).toBe(403)
    expect(await start.json()).toEqual({ ok: false, error: 'cannot_sign_in' })
    expect(await listPasskeys(store, id)).toHaveLength(0)
  })
})

describe('enrolling from a Kinmeet mail session (the switch-over)', () => {
  async function mailSession(
    options: { authAgo?: number; amr?: string[]; address?: string; roles?: P4Role[] } = {},
  ) {
    const at = now() - (options.authAgo ?? 0)
    const token = await signedIn(env.DB, { subject: MAIL_SUB, now: at, roles: options.roles })
    if (options.address) {
      await env.DB.prepare('UPDATE sessions SET address = ? WHERE subject = ?')
        .bind(options.address, `mail:${MAIL_SUB}`)
        .run()
    }
    if (options.amr) {
      await env.DB.prepare('UPDATE sessions SET amr = ? WHERE subject = ?')
        .bind(JSON.stringify(options.amr), `mail:${MAIL_SUB}`)
        .run()
    }
    return token
  }

  async function switchOver(
    token: string,
    beforeFinish: () => void | Promise<void> = () => {},
    authenticator = new SoftAuthenticator(CONFIG),
  ) {
    const start = await call('/api/auth/passkey/switch-over/start', {
      body: {},
      cookies: [cookie(token)],
    })
    if (start.status !== 200) return { start, finish: null, authenticator }
    const { options } = (await start.json()) as { options: PublicKeyCredentialCreationOptionsJSON }
    const ceremony = setCookie(start, CEREMONY_COOKIE)!.value
    const response = await authenticator.register(options)
    await beforeFinish()
    const finish = await call('/api/auth/passkey/switch-over/finish', {
      body: { response },
      cookies: [cookie(token), `${CEREMONY_COOKIE}=${ceremony}`],
    })
    return { start, finish, authenticator }
  }

  it('lets a fresh, two-step mail session enrol the first platform passkey', async () => {
    const id = await managed('sample.twentythree', ['secretary'], MAIL_SUB)
    const token = await mailSession()
    const { finish, authenticator } = await switchOver(token)
    expect(finish!.status).toBe(200)
    expect(await finish!.json()).toEqual({ ok: true })
    expect(await listPasskeys(store, id)).toHaveLength(1)
    // The new passkey signs in on the platform.
    expect((await signIn(authenticator)).finish.status).toBe(200)
  })

  it('refuses once the person already has a passkey', async () => {
    const id = await managed('sample.twentyfour', ['secretary'], MAIL_SUB)
    await enrolDirect(id)
    const { start } = await switchOver(await mailSession())
    expect(start.status).toBe(409)
    expect(await start.json()).toEqual({ ok: false, error: 'already_enrolled' })
    expect(await listPasskeys(store, id)).toHaveLength(1)
  })

  it('offers setting up a passkey only to someone who has none yet (D33)', async () => {
    const setUp = async (token: string) =>
      (
        (await (await call('/api/admin/me', { cookies: [cookie(token)] })).json()) as {
          setUpPasskey: boolean
        }
      ).setUpPasskey
    // A mail session not yet matched to anyone: offered, as the page links them on the way
    // (Nadia, #434).
    expect(await setUp(await mailSession())).toBe(true)
    const id = await managed('sample.twentyeight', ['secretary'], MAIL_SUB)
    // A mail session for a person with no passkey yet: offered.
    expect(await setUp(await mailSession())).toBe(true)
    // Once they have one, the mail session isn't offered it again.
    const authenticator = await enrolDirect(id)
    expect(await setUp(await mailSession())).toBe(false)
    // Nor is a session signed in with the passkey itself.
    const { finish } = await signIn(authenticator)
    expect(await setUp(setCookie(finish, SESSION_COOKIE)!.value)).toBe(false)
  })

  it('refuses a mail sign-in older than 5 minutes, and says where to confirm', async () => {
    await managed('sample.twentyfive', ['secretary'], MAIL_SUB)
    const { start } = await switchOver(await mailSession({ authAgo: 6 * 60 }))
    expect(start.status).toBe(403)
    expect(await start.json()).toEqual({
      ok: false,
      error: 'not_fresh',
      confirm: '/api/auth/sign-in?confirm=1',
    })
  })

  it('checks again at the finish: a mail sign-in that went stale after the start', async () => {
    const id = await managed('sample.twentyfiveb', ['secretary'], MAIL_SUB)
    const { start, finish } = await switchOver(await mailSession(), async () => {
      await env.DB.prepare('UPDATE sessions SET auth_time = ? WHERE subject = ?')
        .bind(now() - 6 * 60, `mail:${MAIL_SUB}`)
        .run()
    })
    expect(start.status).toBe(200)
    expect(finish!.status).toBe(403)
    expect(await finish!.json()).toMatchObject({ ok: false, error: 'not_fresh' })
    expect(await listPasskeys(store, id)).toHaveLength(0)
  })

  it('checks again at the finish: a passkey enrolled after the start', async () => {
    const id = await managed('sample.twentyfivec', ['secretary'], MAIL_SUB)
    let other: SoftAuthenticator | undefined
    const { start, finish, authenticator } = await switchOver(await mailSession(), async () => {
      other = await enrolDirect(id)
    })
    expect(start.status).toBe(200)
    expect(finish!.status).toBe(409)
    expect(await finish!.json()).toEqual({ ok: false, error: 'already_enrolled' })
    expect(await listPasskeys(store, id)).toHaveLength(1)
    // Only the passkey enrolled meanwhile signs in; the switch-over one was never kept.
    expect((await signIn(other!)).finish.status).toBe(200)
    expect((await signIn(authenticator)).finish.status).toBe(400)
  })

  it('refuses a mail sign-in without two steps', async () => {
    await managed('sample.twentysix', ['secretary'], MAIL_SUB)
    const { start } = await switchOver(await mailSession({ amr: ['pwd'] }))
    expect(start.status).toBe(403)
    expect(await start.json()).toMatchObject({ error: 'not_fresh' })
  })

  it('refuses a mail session matched to nobody, and a platform session', async () => {
    const { start } = await switchOver(await mailSession())
    expect(start.status).toBe(403)
    // This session may add people, so it is told where to add its own account.
    expect(await start.json()).toEqual({
      ok: false,
      error: 'not_matched',
      add_people: '/admin/people/new',
    })

    const id = await managed('sample.twentyseven')
    const { finish } = await signIn(await enrolDirect(id))
    const platform = setCookie(finish, SESSION_COOKIE)!.value
    const { start: fromPlatform } = await switchOver(platform)
    expect(fromPlatform.status).toBe(403)
    expect(await fromPlatform.json()).toEqual({ ok: false, error: 'not_a_mail_session' })
  })

  async function linkedSub(id: string) {
    const row = await env.DB.prepare('SELECT oidc_sub FROM people WHERE id = ?')
      .bind(id)
      .first<{ oidc_sub: string | null }>()
    return row?.oidc_sub ?? null
  }

  it('links the managed account with the mail address, then enrols, and audits the link', async () => {
    const id = await managed('sample.linkone')
    const { finish } = await switchOver(
      await mailSession({ address: 'sample.linkone@example.org' }),
    )
    expect(finish!.status).toBe(200)
    expect(await linkedSub(id)).toBe(MAIL_SUB)
    expect(await listPasskeys(store, id)).toHaveLength(1)
    const entry = await env.DB.prepare(
      "SELECT actor, target_id FROM audit_log WHERE action = 'link_mail_account' AND target_id = ?",
    )
      .bind(id)
      .first<{ actor: string; target_id: string }>()
    expect(entry).toEqual({ actor: `mail:${MAIL_SUB}`, target_id: id })
  })

  it('never links from a stale mail sign-in', async () => {
    const id = await managed('sample.linktwo')
    const { start } = await switchOver(
      await mailSession({ address: 'sample.linktwo@example.org', authAgo: 6 * 60 }),
    )
    expect(start.status).toBe(403)
    expect(await start.json()).toMatchObject({ error: 'not_fresh' })
    expect(await linkedSub(id)).toBeNull()
  })

  it('never moves a link from another mail account', async () => {
    const id = await managed('sample.linkthree', ['secretary'], 'usr_someoneelse')
    const { start } = await switchOver(
      await mailSession({ address: 'sample.linkthree@example.org', roles: ['organiser'] }),
    )
    expect(start.status).toBe(403)
    expect(await start.json()).toEqual({ ok: false, error: 'not_matched' })
    expect(await linkedSub(id)).toBe('usr_someoneelse')
  })

  async function linkAudits(id: string) {
    const row = await env.DB.prepare(
      "SELECT count(*) AS n FROM audit_log WHERE action = 'link_mail_account' AND target_id = ?",
    )
      .bind(id)
      .first<{ n: number }>()
    return row?.n ?? 0
  }

  it('never links an own-email account with the same address', async () => {
    const id = await invitePerson(
      store,
      { kind: 'own_email', callName: 'Sample Helper', address: 'sample.linksix@example.org' },
      ACTOR,
    )
    const { start } = await switchOver(
      await mailSession({ address: 'sample.linksix@example.org', roles: ['organiser'] }),
    )
    expect(start.status).toBe(403)
    expect(await start.json()).toEqual({ ok: false, error: 'not_matched' })
    expect(await linkedSub(id)).toBeNull()
    expect(await linkAudits(id)).toBe(0)
  })

  it('never links a suspended or closed account', async () => {
    const suspended = await managed('sample.linkseven')
    await suspendPerson(store, suspended)
    const closed = await managed('sample.linkeight')
    await closePerson(store, closed)
    for (const [id, address] of [
      [suspended, 'sample.linkseven@example.org'],
      [closed, 'sample.linkeight@example.org'],
    ] as const) {
      const { start } = await switchOver(await mailSession({ address, roles: ['organiser'] }))
      expect(start.status).toBe(403)
      expect(await start.json()).toEqual({ ok: false, error: 'not_matched' })
      expect(await linkedSub(id)).toBeNull()
      expect(await linkAudits(id)).toBe(0)
    }
  })

  it('never links from a one-step mail sign-in', async () => {
    const id = await managed('sample.linknine')
    const { start } = await switchOver(
      await mailSession({ address: 'sample.linknine@example.org', amr: ['pwd'] }),
    )
    expect(start.status).toBe(403)
    expect(await start.json()).toMatchObject({ error: 'not_fresh' })
    expect(await linkedSub(id)).toBeNull()
    expect(await linkAudits(id)).toBe(0)
  })

  it('offers no way to add people to someone who cannot', async () => {
    const { start } = await switchOver(
      await mailSession({ address: 'sample.nobody@example.org', roles: ['organiser'] }),
    )
    expect(start.status).toBe(403)
    expect(await start.json()).toEqual({ ok: false, error: 'not_matched' })
  })

  it('links the right account whatever the case of the mail address', async () => {
    const id = await managed('sample.linkten')
    const { finish } = await switchOver(
      await mailSession({ address: 'Sample.LinkTen@Example.org' }),
    )
    expect(finish!.status).toBe(200)
    expect(await linkedSub(id)).toBe(MAIL_SUB)
  })

  it('writes no audit entry when someone else linked the account first', async () => {
    const id = await managed('sample.linkeleven', ['secretary'], 'usr_firsttolink')
    await store.db.batch([
      linkMailAccountStatement(store, id, MAIL_SUB),
      linkAuditEntry(store, { id: `mail:${MAIL_SUB}` }, id, MAIL_SUB, now()),
    ])
    expect(await linkedSub(id)).toBe('usr_firsttolink')
    expect(await linkAudits(id)).toBe(0)
  })

  it('never links an account that already has a passkey', async () => {
    const id = await managed('sample.linkfour')
    await enrolDirect(id)
    const { start } = await switchOver(
      await mailSession({ address: 'sample.linkfour@example.org', roles: ['organiser'] }),
    )
    expect(start.status).toBe(403)
    expect(await start.json()).toEqual({ ok: false, error: 'not_matched' })
    expect(await linkedSub(id)).toBeNull()
  })
})

describe('checking an enrolment link before the passkey dialog opens (C8)', () => {
  // The page asks what a link will do before the person presses anything, so
  // a recovery link can warn that it replaces their passkeys first. The check
  // only looks at the link: it starts no ceremony and uses nothing up.
  const check = (token: string, extraEnv: Record<string, unknown> = {}) =>
    call('/api/auth/passkey/enrol/check', { body: { token }, extraEnv })

  async function ceremonyCount() {
    const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM webauthn_ceremonies').first<{
      n: number
    }>()
    return row?.n
  }

  it('says whether a link is a first passkey or a recovery, and nothing about the person', async () => {
    const id = await managed('sample.checkone')
    for (const kind of ['first', 'recovery'] as const) {
      const link = await issueEnrolmentLink(store, {
        personId: id,
        kind,
        issuedBy: ACTOR,
        now: now(),
      })
      const answer = await check(link.token)
      expect(answer.status).toBe(200)
      expect(await answer.json()).toEqual({ ok: true, kind })
      expect(setCookie(answer, CEREMONY_COOKIE)).toBeNull()
    }
    expect(await ceremonyCount()).toBe(0)
  })

  it('uses nothing up: the same link still enrols afterwards', async () => {
    const id = await managed('sample.checktwo')
    const link = await issueEnrolmentLink(store, {
      personId: id,
      kind: 'recovery',
      issuedBy: ACTOR,
      now: now(),
    })
    expect((await check(link.token)).status).toBe(200)
    expect((await check(link.token)).status).toBe(200)
    const start = await call('/api/auth/passkey/enrol/start', { body: { token: link.token } })
    expect(start.status).toBe(200)
    expect(await start.json()).toMatchObject({ ok: true, kind: 'recovery' })
  })

  it('refuses an expired, used or made-up link', async () => {
    const id = await managed('sample.checkthree')
    const old = await issueEnrolmentLink(store, {
      personId: id,
      kind: 'recovery',
      issuedBy: ACTOR,
      now: now() - 2 * 24 * 60 * 60,
    })
    const expired = await check(old.token)
    expect(expired.status).toBe(410)
    expect(await expired.json()).toEqual({ ok: false, error: 'link_expired' })
    const madeUp = await check('x'.repeat(43))
    expect(madeUp.status).toBe(410)
    expect(await madeUp.json()).toEqual({ ok: false, error: 'link_expired' })
  })

  it('refuses a person who cannot sign in, without saying what kind of link it was', async () => {
    const id = await managed('sample.checkfour')
    const link = await issueEnrolmentLink(store, {
      personId: id,
      kind: 'recovery',
      issuedBy: ACTOR,
      now: now(),
    })
    await suspendPerson(store, id)
    const answer = await check(link.token)
    expect(answer.status).toBe(403)
    expect(await answer.json()).toEqual({ ok: false, error: 'cannot_sign_in' })
  })

  it('is rate limited before it looks at the link', async () => {
    const id = await managed('sample.checkfive')
    const link = await issueEnrolmentLink(store, {
      personId: id,
      kind: 'first',
      issuedBy: ACTOR,
      now: now(),
    })
    allowRate = false
    const answer = await check(link.token)
    expect(answer.status).toBe(429)
    expect(await answer.json()).toEqual({ ok: false, error: 'rate_limited' })
  })

  it('refuses another origin, a malformed token and extra fields', async () => {
    const id = await managed('sample.checksix')
    const link = await issueEnrolmentLink(store, {
      personId: id,
      kind: 'first',
      issuedBy: ACTOR,
      now: now(),
    })
    const other = await call('/api/auth/passkey/enrol/check', {
      body: { token: link.token },
      origin: 'https://example.com',
    })
    expect(other.status).toBe(403)
    const short = await check('short')
    expect(short.status).toBe(400)
    expect(await short.json()).toEqual({ ok: false, error: 'bad_request' })
    const extra = await call('/api/auth/passkey/enrol/check', {
      body: { token: link.token, personId: id },
    })
    expect(extra.status).toBe(400)
  })

  it('answers 503 where passkeys are not set up for the address', async () => {
    const answer = await check('x'.repeat(43), { KINMEET_ENV: 'live' })
    expect(answer.status).toBe(503)
    expect(await answer.json()).toEqual({ ok: false, error: 'unavailable' })
  })
})
