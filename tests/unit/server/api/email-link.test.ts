import { env } from 'cloudflare:test'
import { createApp, createRouter, toWebHandler, type EventHandler } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import adminSignIn from '../../../../server/middleware/10.admin-sign-in'
import meHandler from '../../../../server/api/admin/me.get'
import requestLink from '../../../../server/api/auth/email-link/request.post'
import signInWithLink from '../../../../server/api/auth/email-link/sign-in.post'
import {
  EMAIL_LINKS_PER_HOUR,
  EMAIL_LINK_KEEP_SECONDS,
  EMAIL_LINK_SECONDS,
  redeemEmailLink,
  requestEmailLink,
} from '../../../../server/identity/email-links'
import { createGroup } from '../../../../server/identity/groups'
import {
  closePerson,
  getPerson,
  invitePerson,
  suspendPerson,
} from '../../../../server/identity/people'
import { grantRoleToPerson } from '../../../../server/identity/roles'
import type { P4Role } from '../../../../shared/privacy/roles'
import { identityStoreFromEnv, type IdentityStore } from '../../../../server/identity/store'
import { sha256Hex } from '../../../../server/utils/auth/crypto'
import { OWN_EMAIL_SESSION_SECONDS, SESSION_COOKIE } from '../../../../server/utils/auth/sessions'
import { deleteExpiredRows } from '../../../../server/utils/db/deletion'
import {
  EMAIL_LINK_PAGE,
  sendFailureCode,
  signInLinkMessage,
  signInMailer,
  type OutgoingEmail,
} from '../../../../server/utils/email/sign-in-link'
import messages from '../../../../i18n/locales/en-GB.json'
import { AUTH_ENV } from '../utils/auth/signed-in'

// Email sign-in links for own-email helpers (#232, ADR-0016), through the
// real routes with a fake `send_email` binding. Made-up people, addresses
// and keys only.
// Until #231 adds the `helper` role, no role on main can be held by an
// own-email account, so a made-up helper grant is added here for the people
// in `helpers`. Everything else about grants is the real code.
const helpers = new Map<string, string>()
vi.mock('../../../../server/identity/roles', async (original) => {
  const real = await original<typeof import('../../../../server/identity/roles')>()
  return {
    ...real,
    activeGrants: async (...args: Parameters<typeof real.activeGrants>) => {
      const grants = await real.activeGrants(...args)
      const group = helpers.get(args[1])
      if (group === undefined || grants.length > 0) return grants
      // Suspended, closed and gone people still get nothing.
      const none = await real.activeGrants(args[0], args[1], args[2])
      const [row] = await args[0].db.query.people.findMany({
        where: (people, { eq }) => eq(people.id, args[1]),
      })
      if (!row || (row.status !== 'active' && row.status !== 'invited')) return none
      return [{ role: 'helper' as P4Role, groupId: group }]
    },
  }
})

const ORIGIN = 'https://preview.kinmeet.org.uk'
const ACTOR = 'person:test-secretary'
const FROM = 'no-reply@example.org'
const HELPER_ADDRESS = 'test.helper@example.com'

const TEST_DATA_KEY = `v1.${btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))}`
const TEST_BLIND_INDEX_KEY = 'made-up blind index key for tests, 32 chars or more'

let store: IdentityStore
let allowRate = true
const limiter = { limit: async () => ({ success: allowRate }) }

/** A fake `send_email` binding that keeps what it was given. */
class FakeSender {
  sent: OutgoingEmail[] = []
  fail: Error | null = null
  async send(message: OutgoingEmail) {
    if (this.fail) throw this.fail
    this.sent.push(message)
    return { messageId: 'made-up' }
  }
}
let sender: FakeSender
let errors: ReturnType<typeof vi.spyOn<Console, 'error'>>

const now = () => Math.floor(Date.now() / 1000)

beforeEach(async () => {
  allowRate = true
  sender = new FakeSender()
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  const built = await identityStoreFromEnv({
    DB: env.DB,
    DATA_KEY: TEST_DATA_KEY,
    BLIND_INDEX_KEY: TEST_BLIND_INDEX_KEY,
  })
  if (!built) throw new Error('test keys refused')
  store = built
  helpers.clear()
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions'),
    env.DB.prepare('DELETE FROM email_sign_in_links'),
    env.DB.prepare('DELETE FROM role_assignments'),
    env.DB.prepare('DELETE FROM group_members'),
    env.DB.prepare('DELETE FROM groups'),
    env.DB.prepare('DELETE FROM people'),
  ])
})

afterEach(() => vi.restoreAllMocks())

function app() {
  const router = createRouter()
  router.get('/api/admin/me', meHandler as EventHandler)
  router.post('/api/auth/email-link/request', requestLink as EventHandler)
  router.post('/api/auth/email-link/sign-in', signInWithLink as EventHandler)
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
    SIGN_IN_EMAIL: sender,
    SIGN_IN_EMAIL_FROM: FROM,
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
    extraEnv = {},
    context = {},
  }: {
    body?: unknown
    cookies?: string[]
    origin?: string
    extraEnv?: Record<string, unknown>
    context?: Record<string, unknown>
  } = {},
) {
  const headers: Record<string, string> = {}
  if (cookies.length) headers.Cookie = cookies.join('; ')
  const method = body === undefined ? 'GET' : 'POST'
  if (method === 'POST') {
    headers.Origin = origin
    headers['Content-Type'] = 'application/json'
  }
  return app()(
    new Request(`${ORIGIN}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { cloudflare: { env: routeEnv(extraEnv), ...context } },
  )
}

const ask = (address: string, extra: Parameters<typeof call>[1] = {}) =>
  call('/api/auth/email-link/request', { body: { address }, ...extra })

const redeem = (token: string, extra: Parameters<typeof call>[1] = {}) =>
  call('/api/auth/email-link/sign-in', { body: { token }, ...extra })

function cookieValue(response: Response, name: string): { value: string; line: string } | null {
  for (const line of response.headers.getSetCookie()) {
    const [pair] = line.split(';')
    const [key, ...rest] = pair!.split('=')
    if (key === name && rest.join('=') !== '') return { value: rest.join('='), line }
  }
  return null
}

/** An own-email helper in a made-up local group. */
async function helper(address = HELPER_ADDRESS, { role = true } = {}) {
  const id = await invitePerson(
    store,
    { kind: 'own_email', callName: 'Test Helper', address },
    ACTOR,
  )
  if (role) {
    const group = await createGroup(
      store,
      { kind: 'local_group', slug: `sample-${id.slice(0, 8)}`, name: 'Sample Group' },
      ACTOR,
    )
    helpers.set(id, group)
  }
  return id
}

async function managed(mailbox = 'test-organiser') {
  const id = await invitePerson(
    store,
    { kind: 'managed', callName: 'Test Organiser', mailbox, domain: 'example.org' },
    ACTOR,
  )
  await grantRoleToPerson(store, id, { role: 'secretary' }, ACTOR, now() - 60)
  return id
}

/** The token in the last link the fake sender was given. */
function lastToken(): string {
  const text = sender.sent.at(-1)?.text ?? ''
  const match = new RegExp(`${ORIGIN}${EMAIL_LINK_PAGE}#([A-Za-z0-9_-]+)`).exec(text)
  if (!match) throw new Error('no link sent')
  return match[1]!
}

async function linkRows() {
  const { results } = await env.DB.prepare('SELECT * FROM email_sign_in_links').all<{
    token_hash: string
    person_id: string
    created_at: number
    expires_at: number
    used_at: number | null
    delete_after: number
  }>()
  return results
}

describe('asking for a link', () => {
  it('sends the fixed template, from the one sender, to the address held for the helper', async () => {
    await helper()
    const response = await ask('  Test.Helper@Example.com ')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow')

    expect(sender.sent).toHaveLength(1)
    const message = sender.sent[0]!
    expect(message.from).toBe(FROM)
    expect(message.to).toBe(HELPER_ADDRESS)
    const token = lastToken()
    expect(message).toEqual({
      from: FROM,
      to: HELPER_ADDRESS,
      ...signInLinkMessage(`${ORIGIN}${EMAIL_LINK_PAGE}#${token}`),
    })
    const copy = messages.email.signInLink
    expect(message.subject).toBe(copy.subject)
    expect(message.text.startsWith(`${copy.greeting}\n\n`)).toBe(true)
    // Nothing typed into the form reaches the message but the address it goes to.
    expect(message.text).not.toContain('Test Helper')
  })

  it('keeps only the hash of the token, for 15 minutes of use and an hour in all', async () => {
    const id = await helper()
    const before = now()
    await ask(HELPER_ADDRESS)
    const token = lastToken()
    const [row] = await linkRows()
    expect(row!.person_id).toBe(id)
    expect(row!.token_hash).toBe(await sha256Hex(token))
    expect(JSON.stringify(row)).not.toContain(token)
    expect(JSON.stringify(row)).not.toContain('example.com')
    expect(row!.created_at).toBeGreaterThanOrEqual(before)
    expect(row!.expires_at - row!.created_at).toBe(EMAIL_LINK_SECONDS)
    expect(row!.delete_after - row!.created_at).toBe(EMAIL_LINK_KEEP_SECONDS)
    expect(row!.used_at).toBeNull()
  })

  it('answers the same for an unknown address, a managed account, and a suspended or closed helper', async () => {
    await managed()
    const suspended = await helper('test.suspended@example.com')
    await suspendPerson(store, suspended)
    const closed = await helper('test.closed@example.com')
    await closePerson(store, closed)

    const answers = []
    for (const address of [
      'nobody@example.com',
      'test-organiser@example.org',
      'test.suspended@example.com',
      'test.closed@example.com',
    ]) {
      const response = await ask(address)
      answers.push({ status: response.status, body: await response.text() })
    }
    const known = await helper()
    expect(known).toBeTruthy()
    const sent = await ask(HELPER_ADDRESS)
    answers.push({ status: sent.status, body: await sent.text() })

    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1)
    expect(answers[0]).toEqual({ status: 200, body: JSON.stringify({ ok: true }) })
    // Only the helper who may use a link got one.
    expect(sender.sent.map((m) => m.to)).toEqual([HELPER_ADDRESS])
    expect((await linkRows()).length).toBe(1)
  })

  it('takes at least the same minimum time whether or not a link goes out', async () => {
    await helper()
    const timed = async (address: string) => {
      const start = Date.now()
      await ask(address)
      return Date.now() - start
    }
    expect(await timed('nobody@example.com')).toBeGreaterThanOrEqual(390)
    expect(await timed(HELPER_ADDRESS)).toBeGreaterThanOrEqual(390)
  })

  it('limits each person to a few links an hour, with the same answer when it applies', async () => {
    const id = await helper()
    for (let i = 0; i < EMAIL_LINKS_PER_HOUR; i++) {
      expect((await ask(HELPER_ADDRESS)).status).toBe(200)
    }
    const limited = await ask(HELPER_ADDRESS)
    expect(limited.status).toBe(200)
    expect(await limited.json()).toEqual({ ok: true })
    expect(sender.sent).toHaveLength(EMAIL_LINKS_PER_HOUR)
    // The limit counts by person, found through the blind index, never by the address in clear.
    expect(errors).toHaveBeenCalledWith(JSON.stringify({ code: 'email_link_person_limit' }))
    for (const [line] of errors.mock.calls) {
      expect(String(line)).not.toContain('example.com')
    }

    // An hour on, the count starts again.
    const later = now() + EMAIL_LINK_KEEP_SECONDS + 1
    expect((await requestEmailLink(store, HELPER_ADDRESS, later)).outcome).toBe('send')
    expect(id).toBeTruthy()
  })

  it('answers 429 when the per-network limit applies, whatever the address', async () => {
    await helper()
    allowRate = false
    const known = await ask(HELPER_ADDRESS)
    const unknown = await ask('nobody@example.com')
    expect(known.status).toBe(429)
    expect(unknown.status).toBe(429)
    expect(await known.json()).toEqual(await unknown.json())
    expect(sender.sent).toHaveLength(0)
  })

  it('fails closed, for every address alike, where sending is not set up', async () => {
    await helper()
    for (const extraEnv of [
      { SIGN_IN_EMAIL: undefined },
      { SIGN_IN_EMAIL_FROM: undefined },
      { SIGN_IN_EMAIL_FROM: 'not an address' },
    ]) {
      const known = await ask(HELPER_ADDRESS, { extraEnv })
      const unknown = await ask('nobody@example.com', { extraEnv })
      expect(known.status).toBe(503)
      expect(await known.json()).toEqual({ ok: false, error: 'unavailable' })
      expect(unknown.status).toBe(503)
    }
    expect(sender.sent).toHaveLength(0)
    expect(await linkRows()).toEqual([])
    expect(errors).toHaveBeenCalledWith(JSON.stringify({ code: 'email_link_unavailable' }))
  })

  it('logs a failed send as a code only, and still gives the same answer', async () => {
    await helper()
    sender.fail = Object.assign(new Error(`could not send to ${HELPER_ADDRESS}`), {
      code: 'E_SENDER_DOMAIN_NOT_CONFIGURED',
    })
    const response = await ask(HELPER_ADDRESS)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect(errors).toHaveBeenCalledWith(
      JSON.stringify({ code: 'email_link_send_failed_E_SENDER_DOMAIN_NOT_CONFIGURED' }),
    )
    for (const [line] of errors.mock.calls) {
      expect(String(line)).not.toContain('example.com')
    }
  })

  it('sends after the answer where the runtime can wait for it', async () => {
    await helper()
    const waiting: Promise<unknown>[] = []
    const response = await ask(HELPER_ADDRESS, {
      context: { context: { waitUntil: (p: Promise<unknown>) => waiting.push(p) } },
    })
    expect(response.status).toBe(200)
    expect(waiting).toHaveLength(1)
    await Promise.all(waiting)
    expect(sender.sent).toHaveLength(1)
  })

  it('refuses another origin, a body that is not an address, and extra fields', async () => {
    await helper()
    expect((await ask(HELPER_ADDRESS, { origin: 'https://example.net' })).status).toBe(403)
    expect(
      (
        await call('/api/auth/email-link/request', {
          body: { address: HELPER_ADDRESS, next: '/x' },
        })
      ).status,
    ).toBe(400)
    expect((await call('/api/auth/email-link/request', { body: { address: 7 } })).status).toBe(400)
    expect(sender.sent).toHaveLength(0)
  })
})

describe('signing in with a link', () => {
  it('starts a 7-day own-email session that is never a fresh passkey check', async () => {
    const id = await helper()
    await ask(HELPER_ADDRESS)
    const response = await redeem(lastToken())
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, next: '/admin' })
    const session = cookieValue(response, SESSION_COOKIE)!
    expect(session.line).toMatch(/HttpOnly/i)
    expect(session.line).toMatch(/Secure/i)
    expect(session.line).toMatch(/SameSite=Lax/i)
    expect(session.line).toMatch(new RegExp(`Max-Age=${OWN_EMAIL_SESSION_SECONDS}`))

    const row = await env.DB.prepare('SELECT * FROM sessions').first<Record<string, unknown>>()
    expect(row!.person_id).toBe(id)
    expect(row!.amr).toBe('["email"]')
    expect(row!.reasserted_at).toBeNull()
    expect((row!.expires_at as number) - (row!.created_at as number)).toBe(
      OWN_EMAIL_SESSION_SECONDS,
    )
    // The invitation is accepted by signing in.
    expect((await getPerson(store, id))!.status).toBe('active')

    const me = await call('/api/admin/me', { cookies: [`${SESSION_COOKIE}=${session.value}`] })
    expect(me.status).toBe(200)
  })

  it('works once only', async () => {
    await helper()
    await ask(HELPER_ADDRESS)
    const token = lastToken()
    expect((await redeem(token)).status).toBe(200)
    const again = await redeem(token)
    expect(again.status).toBe(410)
    expect(await again.json()).toEqual({ ok: false, error: 'link_expired' })
    expect((await linkRows())[0]!.used_at).not.toBeNull()
  })

  it('lets only one of two clicks at the same moment sign in', async () => {
    await helper()
    await ask(HELPER_ADDRESS)
    const token = lastToken()
    const statuses = (await Promise.all([redeem(token), redeem(token)])).map((r) => r.status)
    expect(statuses.sort()).toEqual([200, 410])
  })

  it('stops working after 15 minutes', async () => {
    await helper()
    const issued = await requestEmailLink(store, HELPER_ADDRESS, now() - EMAIL_LINK_SECONDS)
    if (issued.outcome !== 'send') throw new Error('expected a link')
    const response = await redeem(issued.token)
    expect(response.status).toBe(410)
    expect(cookieValue(response, SESSION_COOKIE)).toBeNull()
    await expect(
      redeemEmailLink(store, issued.token, now() - EMAIL_LINK_SECONDS + 1),
    ).resolves.toMatchObject({ kind: 'own_email' })
  })

  it('refuses a wrong or malformed token', async () => {
    await helper()
    await ask(HELPER_ADDRESS)
    const wrong = await redeem('A'.repeat(43))
    expect(wrong.status).toBe(410)
    expect((await redeem('short')).status).toBe(400)
    expect((await redeem('not/a+token'.repeat(4))).status).toBe(400)
    expect(cookieValue(wrong, SESSION_COOKIE)).toBeNull()
    // The real link is untouched.
    expect((await redeem(lastToken())).status).toBe(200)
  })

  it('refuses a helper suspended or closed after the link was sent', async () => {
    const suspended = await helper()
    await ask(HELPER_ADDRESS)
    const first = lastToken()
    await suspendPerson(store, suspended)
    const refused = await redeem(first)
    expect(refused.status).toBe(403)
    expect(await refused.json()).toEqual({ ok: false, error: 'cannot_sign_in' })

    const closed = await helper('test.closed@example.com')
    await ask('test.closed@example.com')
    const second = lastToken()
    await closePerson(store, closed)
    expect((await redeem(second)).status).toBe(403)
    expect(await env.DB.prepare('SELECT count(*) AS n FROM sessions').first('n')).toBe(0)
  })

  it('refuses a helper with no role', async () => {
    await helper(HELPER_ADDRESS, { role: false })
    await ask(HELPER_ADDRESS)
    const response = await redeem(lastToken())
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ ok: false, error: 'no_role' })
    expect(cookieValue(response, SESSION_COOKIE)).toBeNull()
  })

  it('never signs in a managed account, even with a link stored for one', async () => {
    const id = await managed()
    expect((await requestEmailLink(store, 'test-organiser@example.org', now())).outcome).toBe(
      'none',
    )
    // A link row for a managed account can only come from outside this code; it still fails.
    const token = 'B'.repeat(43)
    const at = now()
    await env.DB.prepare(
      `INSERT INTO email_sign_in_links (token_hash, person_id, created_at, expires_at, delete_after)
       VALUES (?, ?, ?, ?, ?)`,
    )
      .bind(await sha256Hex(token), id, at, at + EMAIL_LINK_SECONDS, at + EMAIL_LINK_KEEP_SECONDS)
      .run()
    const response = await redeem(token)
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ ok: false, error: 'cannot_sign_in' })
  })

  it('refuses another origin and fails closed without keys', async () => {
    await helper()
    await ask(HELPER_ADDRESS)
    const token = lastToken()
    expect((await redeem(token, { origin: 'https://example.net' })).status).toBe(403)
    expect((await redeem(token, { extraEnv: { DATA_KEY: undefined } })).status).toBe(503)
    allowRate = false
    expect((await redeem(token)).status).toBe(429)
    allowRate = true
    // None of those used the link up.
    expect((await redeem(token)).status).toBe(200)
  })
})

describe('the database keeps link rows short', () => {
  it('refuses a row that works for longer than 15 minutes or is kept past an hour', async () => {
    const id = await helper()
    const at = now()
    const insert = (expires: number, deleteAfter: number) =>
      env.DB.prepare(
        `INSERT INTO email_sign_in_links (token_hash, person_id, created_at, expires_at, delete_after)
         VALUES (?, ?, ?, ?, ?)`,
      )
        .bind('c'.repeat(64), id, at, expires, deleteAfter)
        .run()
    await expect(insert(at + EMAIL_LINK_SECONDS + 1, at + 3600)).rejects.toThrow()
    await expect(insert(at + EMAIL_LINK_SECONDS, at + 3601)).rejects.toThrow()
    await expect(insert(at + EMAIL_LINK_SECONDS, at + 3600)).resolves.toBeTruthy()
  })
})

describe('retention of link rows (P3 "accounts", ADR-0016)', () => {
  it('deletes rows, used or not, once their hour has passed, and not before', async () => {
    await helper()
    const at = now()
    const issued = await requestEmailLink(store, HELPER_ADDRESS, at)
    if (issued.outcome !== 'send') throw new Error('expected a link')
    await requestEmailLink(store, HELPER_ADDRESS, at)
    await redeemEmailLink(store, issued.token, at + 1)

    expect(
      (await deleteExpiredRows(env.DB, at + EMAIL_LINK_KEEP_SECONDS - 1)).email_sign_in_links,
    ).toBe(0)
    expect(await linkRows()).toHaveLength(2)
    expect(
      (await deleteExpiredRows(env.DB, at + EMAIL_LINK_KEEP_SECONDS)).email_sign_in_links,
    ).toBe(2)
    expect(await linkRows()).toEqual([])
  })

  it('deletes a person’s rows with them', async () => {
    const id = await helper()
    const at = now()
    await requestEmailLink(store, HELPER_ADDRESS, at)
    // An invitation never accepted goes after 30 days, and its link rows with it.
    const person = await getPerson(store, id)
    const counts = await deleteExpiredRows(env.DB, person!.deleteAfter)
    expect(counts).toMatchObject({ email_sign_in_links: 1, people: 1 })
    expect(await linkRows()).toEqual([])
  })

  it('goes with the person even outside the job (ON DELETE CASCADE)', async () => {
    const id = await helper()
    await requestEmailLink(store, HELPER_ADDRESS, now())
    await env.DB.prepare('DELETE FROM people WHERE id = ?').bind(id).run()
    expect(await linkRows()).toEqual([])
  })
})

describe('the mailer', () => {
  it('is not set up without a binding or a plain sender address', () => {
    expect(signInMailer({})).toBeNull()
    expect(signInMailer({ SIGN_IN_EMAIL: sender })).toBeNull()
    expect(
      signInMailer({ SIGN_IN_EMAIL: sender, SIGN_IN_EMAIL_FROM: 'Name <a@example.org>' }),
    ).toBeNull()
    expect(signInMailer({ SIGN_IN_EMAIL: sender, SIGN_IN_EMAIL_FROM: FROM })).not.toBeNull()
  })

  it('refuses an address that could add a header', async () => {
    const mailer = signInMailer({ SIGN_IN_EMAIL: sender, SIGN_IN_EMAIL_FROM: FROM })!
    await expect(
      mailer.send({ to: 'a@example.com\r\nBcc: b@example.com', origin: ORIGIN, token: 'x' }),
    ).rejects.toThrow('email_invalid_address')
    await expect(
      mailer.send({ to: 'a@b@example.com', origin: ORIGIN, token: 'x' }),
    ).rejects.toThrow()
    expect(sender.sent).toEqual([])
  })

  it('logs only Cloudflare’s own error codes', () => {
    expect(sendFailureCode(Object.assign(new Error('x'), { code: 'E_RATE_LIMIT_EXCEEDED' }))).toBe(
      'E_RATE_LIMIT_EXCEEDED',
    )
    expect(sendFailureCode(Object.assign(new Error('x'), { code: 'someone@example.com' }))).toBe(
      'unknown',
    )
    expect(sendFailureCode(null)).toBe('unknown')
  })

  it('has a whole template, with no markup and nothing that loads from elsewhere', () => {
    const message = signInLinkMessage('https://preview.kinmeet.org.uk/sign-in-link#token')
    for (const value of Object.values(messages.email.signInLink)) {
      expect(value.trim().length).toBeGreaterThan(0)
      expect(message.text.includes(value) || message.subject === value).toBe(true)
    }
    expect(message.text).not.toMatch(/<[a-z]/i)
    expect(message.text.match(/https:\/\/\S+/g)).toEqual([
      'https://preview.kinmeet.org.uk/sign-in-link#token',
    ])
  })
})
