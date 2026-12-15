import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { dataKeyringFrom } from '../../../../server/crypto/envelope'
import { invitePerson, suspendPerson } from '../../../../server/identity/people'
import { startCeremony, takeCeremony } from '../../../../server/identity/passkeys/ceremonies'
import {
  LIVE_RP_ID,
  PREVIEW_RP_ID,
  passkeyConfig,
  type PasskeyConfig,
} from '../../../../server/identity/passkeys/config'
import {
  issueEnrolmentLink,
  peekEnrolmentLink,
  useEnrolmentLink,
} from '../../../../server/identity/passkeys/enrolment'
import {
  authenticationOptions,
  enrolPasskey,
  listPasskeys,
  registrationOptions,
  revokePasskey,
  verifyPasskey,
} from '../../../../server/identity/passkeys/passkeys'
import { IdentityError, identityDb, type IdentityStore } from '../../../../server/identity/store'
import { deleteExpiredRows } from '../../../../server/utils/db/deletion'
import { SoftAuthenticator } from '../../helpers/soft-authenticator'

// ADR-0016 step 2b, #232. Made-up people, addresses and keys only.
const NOW = 1_800_000_000
const ACTOR = 'mail:test-secretary'
const BLIND_KEY = 'test-blind-index-key-0123456789abcdef'
const ORIGIN = 'https://sample.preview.kinmeet.org.uk'
const CONFIG: PasskeyConfig = { rpID: PREVIEW_RP_ID, rpName: 'Kinmeet', origin: ORIGIN }

let store: IdentityStore

function makeKey(): string {
  const raw = crypto.getRandomValues(new Uint8Array(32))
  return `v1.${btoa(String.fromCharCode(...raw))}`
}

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'no_error'
  } catch (error) {
    if (error instanceof IdentityError) return error.code
    throw error
  }
}

async function managed(mailbox: string): Promise<string> {
  return invitePerson(
    store,
    { kind: 'managed', callName: 'Sample Person', mailbox, domain: 'example.org' },
    ACTOR,
    NOW,
  )
}

async function ownEmail(address: string): Promise<string> {
  return invitePerson(store, { kind: 'own_email', callName: 'Sample Helper', address }, ACTOR, NOW)
}

/** Enrols a made-up passkey for a person, through the real checks. */
async function enrol(personId: string, authenticator = new SoftAuthenticator(CONFIG)) {
  const options = await registrationOptions(store, CONFIG, {
    id: personId,
    userName: 'sample@example.org',
    displayName: 'Sample Person',
  })
  const passkey = await enrolPasskey(store, CONFIG, {
    personId,
    challenge: options.challenge,
    response: await authenticator.register(options),
    now: NOW,
  })
  return { authenticator, passkey }
}

beforeEach(async () => {
  const ring = await dataKeyringFrom(makeKey(), undefined)
  if (!ring) throw new Error('test key refused')
  store = { db: identityDb(env.DB), ring, blindIndexKey: BLIND_KEY }
  await env.DB.batch([
    env.DB.prepare('DELETE FROM enrolment_links'),
    env.DB.prepare('DELETE FROM webauthn_ceremonies'),
    env.DB.prepare('DELETE FROM passkeys'),
    env.DB.prepare('DELETE FROM role_assignments'),
    env.DB.prepare('DELETE FROM group_members'),
    env.DB.prepare('DELETE FROM people'),
  ])
})

describe('passkey settings per environment', () => {
  it('uses the live RP ID only on exact live origins', () => {
    expect(passkeyConfig({ KINMEET_ENV: 'live' }, 'https://kinmeet.org.uk/sign-in')).toEqual({
      rpID: LIVE_RP_ID,
      rpName: 'Kinmeet',
      origin: 'https://kinmeet.org.uk',
    })
    for (const url of [
      'https://mail.kinmeet.org.uk/',
      'https://sample.preview.kinmeet.org.uk/',
      'http://kinmeet.org.uk/',
      'https://kinmeet.org.uk:8443/',
      'https://kinmeet.org.uk.example.com/',
    ]) {
      expect(passkeyConfig({ KINMEET_ENV: 'live' }, url), url).toBeNull()
    }
  })

  it('gives staging and Previews their own RP ID and their own origin', () => {
    expect(passkeyConfig({ KINMEET_ENV: 'preview' }, `${ORIGIN}/sign-in`)).toEqual(CONFIG)
    expect(passkeyConfig({ KINMEET_ENV: 'staging' }, 'https://preview.kinmeet.org.uk/')?.rpID).toBe(
      PREVIEW_RP_ID,
    )
    for (const url of [
      'https://kinmeet.org.uk/',
      'https://a.b.preview.kinmeet.org.uk/',
      'http://sample.preview.kinmeet.org.uk/',
      'https://samplepreview.kinmeet.org.uk/',
    ]) {
      expect(passkeyConfig({ KINMEET_ENV: 'preview' }, url), url).toBeNull()
    }
  })

  it('refuses when the environment is unknown or local is not on localhost', () => {
    expect(passkeyConfig({}, 'https://kinmeet.org.uk/')).toBeNull()
    expect(passkeyConfig({ KINMEET_ENV: 'local' }, 'http://localhost:3000/')?.rpID).toBe(
      'localhost',
    )
    expect(passkeyConfig({ KINMEET_ENV: 'local' }, 'http://example.com/')).toBeNull()
  })
})

describe('ceremonies', () => {
  it('can be finished once, in the browser that started them, for the same purpose', async () => {
    const started = await startCeremony(store, {
      purpose: 'sign_in',
      challenge: 'c2FtcGxlLWNoYWxsZW5nZS0x',
      personId: null,
      now: NOW,
    })
    expect(await takeCeremony(store, { binding: 'other', purpose: 'sign_in', now: NOW })).toBeNull()
    expect(
      await takeCeremony(store, { binding: started.binding, purpose: 'sign_in', now: NOW + 1 }),
    ).toEqual({ purpose: 'sign_in', challenge: 'c2FtcGxlLWNoYWxsZW5nZS0x', personId: null })
    // Used: gone.
    expect(
      await takeCeremony(store, { binding: started.binding, purpose: 'sign_in', now: NOW + 2 }),
    ).toBeNull()

    // The wrong purpose or a late finish uses it up too, so it can't be retried.
    const person = await managed('sample.one')
    const second = await startCeremony(store, {
      purpose: 'register',
      challenge: 'c2FtcGxlLWNoYWxsZW5nZS0y',
      personId: person,
      now: NOW,
    })
    expect(
      await takeCeremony(store, { binding: second.binding, purpose: 'sign_in', now: NOW }),
    ).toBeNull()
    expect(
      await takeCeremony(store, { binding: second.binding, purpose: 'register', now: NOW }),
    ).toBeNull()
    const late = await startCeremony(store, {
      purpose: 'sign_in',
      challenge: 'c2FtcGxlLWNoYWxsZW5nZS0z',
      personId: null,
      now: NOW,
    })
    expect(
      await takeCeremony(store, { binding: late.binding, purpose: 'sign_in', now: late.expiresAt }),
    ).toBeNull()
  })

  it('keeps only a hash of the cookie value, and refuses enrolment without a person', async () => {
    const started = await startCeremony(store, {
      purpose: 'sign_in',
      challenge: 'c2FtcGxlLWNoYWxsZW5nZS00',
      personId: null,
      now: NOW,
    })
    const row = await env.DB.prepare('SELECT binding_hash FROM webauthn_ceremonies').first<{
      binding_hash: string
    }>()
    expect(row?.binding_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(row?.binding_hash).not.toContain(started.binding)
    await expect(
      env.DB.prepare(
        `INSERT INTO webauthn_ceremonies (binding_hash, purpose, challenge, person_id, created_at, expires_at)
         VALUES (?, 'register', 'c2FtcGxlLWNoYWxsZW5nZS01', NULL, ?, ?)`,
      )
        .bind('a'.repeat(64), NOW, NOW + 60)
        .run(),
    ).rejects.toThrow()
  })
})

describe('enrolling and signing in with a passkey', () => {
  it('enrols a passkey and signs in with it, returning the person', async () => {
    const person = await managed('sample.one')
    const { authenticator, passkey } = await enrol(person)
    expect(await listPasskeys(store, person)).toHaveLength(1)

    const options = await authenticationOptions(CONFIG)
    expect(options.allowCredentials ?? []).toEqual([])
    expect(options.userVerification).toBe('required')
    const result = await verifyPasskey(store, CONFIG, {
      challenge: options.challenge,
      response: await authenticator.signIn(options),
      now: NOW + 60,
    })
    expect(result.person.id).toBe(person)
    expect(result.passkeyId).toBe(passkey.id)
    const stored = (await listPasskeys(store, person))[0]
    expect(stored).toMatchObject({ counter: 1, lastUsedAt: NOW + 60 })
  })

  it('asks for a discoverable, user-verified passkey and excludes ones already enrolled', async () => {
    const person = await managed('sample.one')
    await enrol(person)
    const options = await registrationOptions(store, CONFIG, {
      id: person,
      userName: 'sample@example.org',
      displayName: 'Sample Person',
    })
    expect(options.rp.id).toBe(PREVIEW_RP_ID)
    expect(options.authenticatorSelection).toMatchObject({
      residentKey: 'required',
      userVerification: 'required',
    })
    expect(options.excludeCredentials).toHaveLength(1)
  })

  it('refuses a response for another origin, RP ID or challenge, or without user verification', async () => {
    const person = await managed('sample.one')
    const options = await registrationOptions(store, CONFIG, {
      id: person,
      userName: 'sample@example.org',
      displayName: 'Sample Person',
    })
    const attempt = async (
      response: Parameters<typeof enrolPasskey>[2]['response'],
      challenge = options.challenge,
    ) => code(enrolPasskey(store, CONFIG, { personId: person, challenge, response, now: NOW }))

    const a = new SoftAuthenticator(CONFIG)
    expect(await attempt(await a.register(options, { origin: 'https://kinmeet.org.uk' }))).toBe(
      'passkey_invalid',
    )
    expect(await attempt(await a.register(options, { rpID: LIVE_RP_ID }))).toBe('passkey_invalid')
    expect(await attempt(await a.register(options), 'b3RoZXItY2hhbGxlbmdlLXZhbHVl')).toBe(
      'passkey_invalid',
    )
    const noUv = new SoftAuthenticator({ ...CONFIG, skipUserVerification: true })
    expect(await attempt(await noUv.register(options))).toBe('passkey_invalid')
    expect(await listPasskeys(store, person)).toHaveLength(0)

    // Signing in: another origin, another challenge, or no user verification.
    const { authenticator } = await enrol(person)
    const signIn = await authenticationOptions(CONFIG)
    const check = async (
      response: Parameters<typeof verifyPasskey>[2]['response'],
      challenge = signIn.challenge,
    ) => code(verifyPasskey(store, CONFIG, { challenge, response, now: NOW }))
    expect(
      await check(await authenticator.signIn(signIn, { origin: 'https://kinmeet.org.uk' })),
    ).toBe('passkey_invalid')
    expect(await check(await authenticator.signIn(signIn), 'b3RoZXItY2hhbGxlbmdlLXZhbHVl')).toBe(
      'passkey_invalid',
    )
    // A passkey enrolled with user verification, used without it.
    expect(await check(await authenticator.signIn(signIn, { skipUserVerification: true }))).toBe(
      'passkey_invalid',
    )
    // A response made for the live RP ID, sent to a Preview.
    expect(await check(await authenticator.signIn(signIn, { rpID: LIVE_RP_ID }))).toBe(
      'passkey_invalid',
    )
    // None of those refusals moved the counter or the last-used time.
    expect((await listPasskeys(store, person))[0]).toMatchObject({ counter: 0, lastUsedAt: null })
  })

  it('lets only one of two uses with the same counter through when they arrive together', async () => {
    const person = await managed('sample.one')
    const { authenticator } = await enrol(person)
    const first = await authenticationOptions(CONFIG)
    const second = await authenticationOptions(CONFIG)
    // A cloned key: two responses carrying the same counter, each for its own challenge.
    const a = await authenticator.signIn(first, { counter: 3 })
    const b = await authenticator.signIn(second, { counter: 3 })
    const results = await Promise.all([
      code(verifyPasskey(store, CONFIG, { challenge: first.challenge, response: a, now: NOW })),
      code(verifyPasskey(store, CONFIG, { challenge: second.challenge, response: b, now: NOW })),
    ])
    expect(results.sort()).toEqual(['no_error', 'passkey_counter_stale'])
    expect((await listPasskeys(store, person))[0]).toMatchObject({ counter: 3 })
  })

  it('refuses a sign-in with the wrong user handle, a stale counter or an unknown passkey', async () => {
    const one = await managed('sample.one')
    const two = await managed('sample.two')
    const { authenticator } = await enrol(one)
    const options = await authenticationOptions(CONFIG)

    const wrongHandle = await authenticator.signIn(options, {
      userHandle: btoa(two).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'),
    })
    expect(
      await code(
        verifyPasskey(store, CONFIG, {
          challenge: options.challenge,
          response: wrongHandle,
          now: NOW,
        }),
      ),
    ).toBe('passkey_not_found')
    // A user handle that isn't base64url at all is refused the same way.
    expect(
      await code(
        verifyPasskey(store, CONFIG, {
          challenge: options.challenge,
          response: await authenticator.signIn(options, { userHandle: '!!not base64!!' }),
          now: NOW,
        }),
      ),
    ).toBe('passkey_not_found')

    await verifyPasskey(store, CONFIG, {
      challenge: options.challenge,
      response: await authenticator.signIn(options, { counter: 5 }),
      now: NOW,
    })
    // A cloned key replaying an older counter. The library refuses it; the
    // compare-and-set on the counter covers two uses arriving at once.
    expect(
      await code(
        verifyPasskey(store, CONFIG, {
          challenge: options.challenge,
          response: await authenticator.signIn(options, { counter: 5 }),
          now: NOW,
        }),
      ),
    ).toBe('passkey_invalid')

    const stranger = new SoftAuthenticator(CONFIG)
    await stranger.register(
      await registrationOptions(store, CONFIG, {
        id: two,
        userName: 'sample@example.org',
        displayName: 'Sample',
      }),
    )
    expect(
      await code(
        verifyPasskey(store, CONFIG, {
          challenge: options.challenge,
          response: await stranger.signIn(options),
          now: NOW,
        }),
      ),
    ).toBe('passkey_not_found')

    // A re-check must be made with the person's own passkey.
    expect(
      await code(
        verifyPasskey(store, CONFIG, {
          challenge: options.challenge,
          response: await authenticator.signIn(options),
          personId: two,
          now: NOW,
        }),
      ),
    ).toBe('passkey_not_found')
  })

  it('refuses suspended people, and the same passkey twice', async () => {
    const person = await managed('sample.one')
    const { authenticator } = await enrol(person)
    // The same credential id can't be enrolled a second time.
    const again = await registrationOptions(store, CONFIG, {
      id: person,
      userName: 'sample@example.org',
      displayName: 'Sample Person',
    })
    expect(
      await code(
        enrolPasskey(store, CONFIG, {
          personId: person,
          challenge: again.challenge,
          response: await authenticator.register(again),
          now: NOW,
        }),
      ),
    ).toBe('passkey_invalid')

    await suspendPerson(store, person, NOW)
    const signIn = await authenticationOptions(CONFIG)
    expect(
      await code(
        verifyPasskey(store, CONFIG, {
          challenge: signIn.challenge,
          response: await authenticator.signIn(signIn),
          now: NOW,
        }),
      ),
    ).toBe('cannot_sign_in')
  })

  it('revokes one passkey, only for its owner', async () => {
    const one = await managed('sample.one')
    const two = await managed('sample.two')
    const { passkey } = await enrol(one)
    expect(await code(revokePasskey(store, two, passkey.id))).toBe('passkey_not_found')
    await revokePasskey(store, one, passkey.id)
    expect(await listPasskeys(store, one)).toHaveLength(0)
  })

  it('stores only the public half of a passkey', async () => {
    const person = await managed('sample.one')
    await enrol(person)
    const row = await env.DB.prepare('SELECT * FROM passkeys').first<Record<string, unknown>>()
    expect(Object.keys(row ?? {}).sort()).toEqual([
      'backed_up',
      'counter',
      'created_at',
      'credential_id',
      'device_type',
      'id',
      'last_used_at',
      'person_id',
      'public_key',
      'transports',
    ])
  })
})

describe('enrolment links', () => {
  it('lets a managed account enrol once, and a recovery link removes the old passkeys', async () => {
    const person = await managed('sample.one')
    const { token } = await issueEnrolmentLink(store, {
      personId: person,
      kind: 'first',
      issuedBy: ACTOR,
      now: NOW,
    })
    expect(await peekEnrolmentLink(store, token, NOW + 60)).toEqual({
      personId: person,
      kind: 'first',
    })
    const first = await enrol(person)
    const used = await useEnrolmentLink(store, token, {
      personId: person,
      keepPasskeyId: first.passkey.id,
      now: NOW + 60,
    })
    expect(used).toMatchObject({ kind: 'first', revokedPasskeys: 0 })
    // Single use.
    expect(
      await code(
        useEnrolmentLink(store, token, {
          personId: person,
          keepPasskeyId: first.passkey.id,
          now: NOW + 61,
        }),
      ),
    ).toBe('enrolment_link_invalid')

    const recovery = await issueEnrolmentLink(store, {
      personId: person,
      kind: 'recovery',
      issuedBy: ACTOR,
      now: NOW + 100,
    })
    const second = await enrol(person)
    expect(
      await useEnrolmentLink(store, recovery.token, {
        personId: person,
        keepPasskeyId: second.passkey.id,
        now: NOW + 160,
      }),
    ).toMatchObject({ kind: 'recovery', revokedPasskeys: 1 })
    expect((await listPasskeys(store, person)).map((p) => p.id)).toEqual([second.passkey.id])
  })

  it('refuses expired links, links for someone else, own-email accounts and suspended people', async () => {
    const one = await managed('sample.one')
    const two = await managed('sample.two')
    const helper = await ownEmail('helper@example.com')
    expect(
      await code(
        issueEnrolmentLink(store, { personId: helper, kind: 'first', issuedBy: ACTOR, now: NOW }),
      ),
    ).toBe('enrolment_not_for_own_email')

    const { token, expiresAt } = await issueEnrolmentLink(store, {
      personId: one,
      kind: 'first',
      issuedBy: ACTOR,
      now: NOW,
    })
    expect(expiresAt).toBe(NOW + 24 * 60 * 60)
    expect(await peekEnrolmentLink(store, token, expiresAt)).toBeNull()
    expect(
      await code(
        useEnrolmentLink(store, token, { personId: one, keepPasskeyId: 'x', now: expiresAt }),
      ),
    ).toBe('enrolment_link_invalid')

    const other = await issueEnrolmentLink(store, {
      personId: one,
      kind: 'first',
      issuedBy: ACTOR,
      now: NOW,
    })
    expect(
      await code(
        useEnrolmentLink(store, other.token, { personId: two, keepPasskeyId: 'x', now: NOW }),
      ),
    ).toBe('enrolment_link_invalid')

    await suspendPerson(store, two, NOW)
    expect(
      await code(
        issueEnrolmentLink(store, { personId: two, kind: 'recovery', issuedBy: ACTOR, now: NOW }),
      ),
    ).toBe('cannot_sign_in')
  })

  it('refuses enrolment and an outstanding link once the person is suspended', async () => {
    // Suspending someone leaves their links in place, so these checks are what stop them.
    const person = await managed('sample.one')
    const { token } = await issueEnrolmentLink(store, {
      personId: person,
      kind: 'first',
      issuedBy: ACTOR,
      now: NOW,
    })
    const enrolled = await enrol(person)
    await suspendPerson(store, person, NOW + 1)

    expect(
      await code(
        useEnrolmentLink(store, token, {
          personId: person,
          keepPasskeyId: enrolled.passkey.id,
          now: NOW + 2,
        }),
      ),
    ).toBe('cannot_sign_in')

    const options = await registrationOptions(store, CONFIG, {
      id: person,
      userName: 'sample@example.org',
      displayName: 'Sample Person',
    })
    expect(
      await code(
        enrolPasskey(store, CONFIG, {
          personId: person,
          challenge: options.challenge,
          response: await new SoftAuthenticator(CONFIG).register(options),
          now: NOW + 3,
        }),
      ),
    ).toBe('cannot_sign_in')
    expect(await listPasskeys(store, person)).toHaveLength(1)
  })

  it('replaces an earlier link, keeps only a hash, and refuses one longer than 24 hours', async () => {
    const person = await managed('sample.one')
    const first = await issueEnrolmentLink(store, {
      personId: person,
      kind: 'first',
      issuedBy: ACTOR,
      now: NOW,
    })
    await issueEnrolmentLink(store, {
      personId: person,
      kind: 'first',
      issuedBy: ACTOR,
      now: NOW + 1,
    })
    expect(await peekEnrolmentLink(store, first.token, NOW + 2)).toBeNull()
    const rows = await env.DB.prepare('SELECT token_hash FROM enrolment_links').all<{
      token_hash: string
    }>()
    expect(rows.results).toHaveLength(1)
    expect(rows.results[0]!.token_hash).toMatch(/^[0-9a-f]{64}$/)
    await expect(
      env.DB.prepare(
        `INSERT INTO enrolment_links (token_hash, person_id, kind, issued_by, created_at, expires_at)
         VALUES (?, ?, 'first', ?, ?, ?)`,
      )
        .bind('b'.repeat(64), person, ACTOR, NOW, NOW + 86401)
        .run(),
    ).rejects.toThrow()
  })
})

describe('retention (ADR-0016)', () => {
  it('deletes expired ceremonies and links, and passkeys with the person', async () => {
    const person = await managed('sample.one')
    await enrol(person)
    await startCeremony(store, {
      purpose: 'sign_in',
      challenge: 'c2FtcGxlLWNoYWxsZW5nZS02',
      personId: null,
      now: NOW,
    })
    await issueEnrolmentLink(store, { personId: person, kind: 'first', issuedBy: ACTOR, now: NOW })

    let counts = await deleteExpiredRows(env.DB, NOW + 599)
    expect(counts).toMatchObject({ webauthn_ceremonies: 0, enrolment_links: 0, people: 0 })
    counts = await deleteExpiredRows(env.DB, NOW + 600)
    expect(counts).toMatchObject({ webauthn_ceremonies: 1, enrolment_links: 0 })
    counts = await deleteExpiredRows(env.DB, NOW + 86400)
    expect(counts).toMatchObject({ enrolment_links: 1, people: 0 })

    // The invitation was never accepted: the person goes after 30 days, with their passkey.
    counts = await deleteExpiredRows(env.DB, NOW + 30 * 86400)
    expect(counts.people).toBe(1)
    const left = await env.DB.prepare('SELECT count(*) AS n FROM passkeys').first<{ n: number }>()
    expect(left?.n).toBe(0)
  })
})
