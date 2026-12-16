import { env } from 'cloudflare:test'
import { createApp, createRouter, toWebHandler } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import adminAccess from '../../../../server/middleware/10.admin-sign-in'
import directoryHandler from '../../../../server/api/admin/directory/index.get'
import { dataKeyringFromEnv } from '../../../../server/crypto/envelope'
import { readDirectory } from '../../../../server/identity/directory'
import { createGroup, nestGroup, setMember } from '../../../../server/identity/groups'
import {
  closePerson,
  invitePerson,
  recordSignIn,
  suspendPerson,
} from '../../../../server/identity/people'
import {
  activeGrants,
  endRole,
  grantRoleToPerson,
  grantRoleToTeam,
} from '../../../../server/identity/roles'
import { identityDb, type IdentityStore } from '../../../../server/identity/store'
import { p4Roles, type P4Role } from '../../../../shared/privacy/roles'
import { AUTH_ENV, cookie, signedIn } from '../utils/auth/signed-in'

// The volunteer directory (#234). Made-up people, groups and keys only.
const NOW = 1_800_000_000
const ACTOR = 'mail:test-secretary'
const DOMAIN = 'example.org'
const BLIND_KEY = 'test-blind-index-key-0123456789abcdef'
const GRANT = { roleGrant: true }
const TWO = { roleGrant: true, confirmedBy: 'mail:test-deputy' }
const ORIGIN = 'https://kinmeet-staging.kinmeet.workers.dev'

function makeKey(): string {
  const raw = crypto.getRandomValues(new Uint8Array(32))
  return `v1.${btoa(String.fromCharCode(...raw))}`
}

let dataKey: string
let store: IdentityStore

beforeEach(async () => {
  dataKey = makeKey()
  const ring = await dataKeyringFromEnv({ DATA_KEY: dataKey })
  if (!ring) throw new Error('test key refused')
  store = { db: identityDb(env.DB), ring, blindIndexKey: BLIND_KEY }
  await env.DB.batch([
    env.DB.prepare('DELETE FROM role_assignments'),
    env.DB.prepare('DELETE FROM group_members'),
    env.DB.prepare('DELETE FROM group_subgroups'),
    env.DB.prepare('DELETE FROM groups'),
    env.DB.prepare('DELETE FROM people'),
  ])
})

afterEach(() => vi.restoreAllMocks())

/** A managed account that has signed in, so it is active. */
async function volunteer(mailbox: string, callName: string): Promise<string> {
  const id = await invitePerson(
    store,
    { kind: 'managed', callName, mailbox, domain: DOMAIN },
    ACTOR,
    NOW - 100,
  )
  await recordSignIn(store, id, NOW - 50)
  return id
}

/** A small made-up network: a board, a central team, two local groups nested in one. */
async function network() {
  const ash = await volunteer('test.ash', 'Test Ash')
  const birch = await volunteer('test.birch', 'Test Birch')
  const cedar = await volunteer('test.cedar', 'Test Cedar')
  const dove = await volunteer('test.dove', 'Test Dove')
  const invited = await invitePerson(
    store,
    { kind: 'managed', callName: 'Test Invited', mailbox: 'test.invited', domain: DOMAIN },
    ACTOR,
    NOW - 100,
  )
  const suspended = await volunteer('test.suspended', 'Test Suspended')
  const closed = await volunteer('test.closed', 'Test Closed')

  const board = await createGroup(store, { kind: 'team', slug: 'board', name: 'Board' }, ACTOR)
  const all = await createGroup(
    store,
    { kind: 'team', slug: 'group-volunteers', name: 'All group volunteers' },
    ACTOR,
  )
  const sample = await createGroup(
    store,
    { kind: 'local_group', slug: 'sample', name: 'Sample Group' },
    ACTOR,
  )
  const other = await createGroup(
    store,
    { kind: 'local_group', slug: 'other-sample', name: 'Other Sample Group' },
    ACTOR,
  )
  const safeguarding = await createGroup(
    store,
    { kind: 'team', slug: 'safeguarding', name: 'Safeguarding' },
    ACTOR,
  )
  await grantRoleToTeam(store, board, { role: 'trustee' }, ACTOR, NOW - 10)
  await grantRoleToTeam(store, all, { role: 'central_team' }, ACTOR, NOW - 10)
  await grantRoleToTeam(store, safeguarding, { role: 'safeguarding_lead', ...TWO }, ACTOR, NOW - 10)
  await nestGroup(store, all, sample, ACTOR, GRANT, NOW - 10)
  await nestGroup(store, all, other, ACTOR, GRANT, NOW - 10)

  await setMember(store, board, ash, 'manager', ACTOR, GRANT, NOW - 10)
  await setMember(store, sample, birch, 'manager', ACTOR, GRANT, NOW - 10)
  await setMember(store, sample, cedar, 'member', ACTOR, GRANT, NOW - 10)
  await setMember(store, other, dove, 'member', ACTOR, GRANT, NOW - 10)
  await setMember(store, safeguarding, dove, 'member', ACTOR, TWO, NOW - 10)
  for (const person of [invited, suspended, closed])
    await setMember(store, sample, person, 'member', ACTOR, GRANT, NOW - 10)
  await grantRoleToPerson(
    store,
    birch,
    { role: 'organiser', scopeGroupId: sample },
    ACTOR,
    NOW - 10,
  )
  await grantRoleToPerson(store, cedar, { role: 'treasurer' }, ACTOR, NOW - 10)
  const ended = await grantRoleToPerson(store, cedar, { role: 'secretary' }, ACTOR, NOW - 10)
  await endRole(store, ended, ACTOR, NOW - 5)
  await suspendPerson(store, suspended, NOW - 5)
  await closePerson(store, closed, NOW - 5)

  // Kit's cases (#334). A group nested inside the team that holds the safeguarding lead's role:
  // nestGroup refuses this today, so it is written straight in, as an older or hand-made row
  // would be. Its members must never be listed as the lead.
  const elm = await volunteer('test.elm', 'Test Elm')
  const support = await createGroup(
    store,
    { kind: 'team', slug: 'safeguarding-support', name: 'Safeguarding support' },
    ACTOR,
  )
  await env.DB.prepare(
    `INSERT INTO group_subgroups (parent_id, child_id, added_at, added_by) VALUES (?, ?, ?, ?)`,
  )
    .bind(safeguarding, support, NOW - 10, ACTOR)
    .run()
  await setMember(store, support, elm, 'member', ACTOR, TWO, NOW - 10)
  // An own-email account in a team that carries a role it may not hold. setMember refuses that,
  // so the membership is written straight in too.
  const fern = await invitePerson(
    store,
    { kind: 'own_email', callName: 'Test Fern', address: 'test.fern@example.com' },
    ACTOR,
    NOW - 100,
  )
  await recordSignIn(store, fern, NOW - 50)
  await env.DB.prepare(
    `INSERT INTO group_members (group_id, person_id, role, added_at, added_by)
     VALUES (?, ?, 'member', ?, ?)`,
  )
    .bind(board, fern, NOW - 10, ACTOR)
    .run()
  // A role that starts later than now.
  await grantRoleToPerson(store, ash, { role: 'chair' }, ACTOR, NOW + 60)

  return {
    ash,
    birch,
    cedar,
    dove,
    elm,
    fern,
    invited,
    suspended,
    closed,
    board,
    all,
    sample,
    other,
    support,
  }
}

describe('the directory', () => {
  it('lists active people only, by community name, with exactly the allowed fields', async () => {
    const ids = await network()
    const { people } = await readDirectory(store, NOW)
    expect(people.map((person) => person.callName)).toEqual([
      'Test Ash',
      'Test Birch',
      'Test Cedar',
      'Test Dove',
      'Test Elm',
      'Test Fern',
    ])
    for (const person of people) {
      expect(Object.keys(person).sort()).toEqual(['callName', 'groups', 'id', 'roles'])
      for (const group of person.groups)
        expect(Object.keys(group).sort()).toEqual(['id', 'kind', 'member', 'name', 'slug'])
      for (const role of person.roles) expect(Object.keys(role).sort()).toEqual(['group', 'role'])
    }
    const listed = people.map((person) => person.id)
    for (const left of [ids.invited, ids.suspended, ids.closed]) expect(listed).not.toContain(left)
  })

  it('never returns a sign-in address, mailbox or anything sealed', async () => {
    await network()
    const text = JSON.stringify(await readDirectory(store, NOW))
    expect(text).not.toContain('@')
    expect(text).not.toContain(DOMAIN)
    expect(text).not.toContain('test.ash')
    expect(text).not.toContain('example.com')
    expect(text).not.toMatch(/e1\.v1\./)
    for (const hidden of ['Test Invited', 'Test Suspended', 'Test Closed'])
      expect(text).not.toContain(hidden)
  })

  it('gives each person their roles, through teams and nested groups too', async () => {
    const ids = await network()
    const { people } = await readDirectory(store, NOW)
    const of = (id: string) => people.find((person) => person.id === id)!
    // The chair's role starts later, so it isn't shown yet.
    expect(of(ids.ash).roles).toEqual([{ role: 'trustee', group: null }])
    expect(of(ids.birch).roles).toEqual([
      {
        role: 'organiser',
        group: { id: ids.sample, slug: 'sample', name: 'Sample Group', kind: 'local_group' },
      },
      // From "All group volunteers", which Sample Group sits inside.
      { role: 'central_team', group: null },
    ])
    // The ended secretary role is gone.
    expect(of(ids.cedar).roles.map((role) => role.role)).toEqual(['central_team', 'treasurer'])
    expect(of(ids.dove).roles.map((role) => role.role)).toEqual([
      'central_team',
      'safeguarding_lead',
    ])
    expect(of(ids.birch).groups).toEqual([
      {
        id: ids.sample,
        slug: 'sample',
        name: 'Sample Group',
        kind: 'local_group',
        member: 'manager',
      },
    ])
  })

  it("never shows a team's two-person role to members of a group nested inside it", async () => {
    const ids = await network()
    const { people } = await readDirectory(store, NOW)
    const elm = people.find((person) => person.id === ids.elm)!
    expect(elm.roles).toEqual([])
    expect(elm.groups.map((group) => group.slug)).toEqual(['safeguarding-support'])
    // Only the safeguarding team's own member is listed as the lead.
    expect(
      people
        .filter((person) => person.roles.some((held) => held.role === 'safeguarding_lead'))
        .map((person) => person.id),
    ).toEqual([ids.dove])
  })

  it('never shows an own-email account a role it may not hold', async () => {
    const ids = await network()
    const { people } = await readDirectory(store, NOW)
    const fern = people.find((person) => person.id === ids.fern)!
    expect(fern.roles).toEqual([])
    expect(fern.groups.map((group) => group.slug)).toEqual(['board'])
  })

  it('shows a role that starts later only once it has started', async () => {
    const ids = await network()
    const later = await readDirectory(store, NOW + 60)
    expect(later.people.find((person) => person.id === ids.ash)!.roles).toEqual([
      { role: 'trustee', group: null },
      { role: 'chair', group: null },
    ])
  })

  it('agrees with activeGrants for everyone it lists', async () => {
    await network()
    const { people } = await readDirectory(store, NOW)
    for (const person of people) {
      const grants = await activeGrants(store, person.id, NOW)
      expect(person.roles.map((role) => `${role.role}:${role.group?.id ?? ''}`).sort()).toEqual(
        grants.map((grant) => `${grant.role}:${grant.groupId ?? ''}`).sort(),
      )
    }
  })

  it('lists each group with its managers, members, roles and nested groups', async () => {
    const ids = await network()
    const { groups } = await readDirectory(store, NOW)
    expect(groups.map((group) => group.name)).toEqual([
      'All group volunteers',
      'Board',
      'Other Sample Group',
      'Safeguarding',
      'Safeguarding support',
      'Sample Group',
    ])
    const of = (id: string) => groups.find((group) => group.id === id)!
    for (const group of groups) {
      expect(Object.keys(group).sort()).toEqual([
        'id',
        'kind',
        'managers',
        'members',
        'name',
        'parents',
        'roles',
        'slug',
        'subgroups',
      ])
    }
    expect(of(ids.all).subgroups.map((group) => group.name)).toEqual([
      'Other Sample Group',
      'Sample Group',
    ])
    expect(of(ids.all).roles).toEqual([{ role: 'central_team', group: null }])
    expect(of(ids.sample).parents.map((group) => group.slug)).toEqual(['group-volunteers'])
    // Invited, suspended and closed members are left out.
    expect(of(ids.sample).managers).toEqual([{ id: ids.birch, callName: 'Test Birch' }])
    expect(of(ids.sample).members).toEqual([{ id: ids.cedar, callName: 'Test Cedar' }])
    expect(of(ids.board).managers).toEqual([{ id: ids.ash, callName: 'Test Ash' }])
    expect(of(ids.board).members).toEqual([{ id: ids.fern, callName: 'Test Fern' }])
    expect(of(ids.support).parents.map((group) => group.slug)).toEqual(['safeguarding'])
  })

  it('is empty when nobody is set up yet', async () => {
    expect(await readDirectory(store, NOW)).toEqual({ people: [], groups: [] })
  })
})

describe('GET /api/admin/directory', () => {
  function app() {
    const router = createRouter()
    router.get('/api/admin/directory', directoryHandler)
    const instance = createApp()
    instance.use(adminAccess)
    instance.use(router)
    return toWebHandler(instance)
  }

  async function call(session: string | null, extra: object = {}) {
    const headers: Record<string, string> = { Origin: ORIGIN }
    if (session) headers.Cookie = cookie(session)
    const response = await app()(new Request(`${ORIGIN}/api/admin/directory`, { headers }), {
      cloudflare: {
        env: {
          DB: env.DB,
          SITE_ORIGIN: ORIGIN,
          KINMEET_ENV: 'staging',
          DATA_KEY: dataKey,
          BLIND_INDEX_KEY: BLIND_KEY,
          ...AUTH_ENV,
          ...extra,
        },
      },
    })
    return { status: response.status, body: (await response.json()) as Record<string, unknown> }
  }

  /** The audit entries for one made-up reader. The log can't be emptied, so each test has its own. */
  async function entriesFor(subject: string) {
    const { results } = await env.DB.prepare(
      `SELECT actor, action, target_table, target_id FROM audit_log WHERE actor = ?`,
    )
      .bind(`mail:${subject}`)
      .all<Record<string, unknown>>()
    return results
  }

  /** Network-wide roles; the developer, helpers and the group roles don't read it (#334). */
  const notReaders: readonly string[] = [
    'developer',
    'helper',
    'organiser',
    'group_safeguarding_contact',
  ]

  it('shows the directory to every network-wide role, and audits each read', async () => {
    await network()
    const readers = p4Roles.filter((role) => !notReaders.includes(role))
    for (const role of readers) {
      const subject = `test-reader-${role}-${crypto.randomUUID()}`
      const reply = await call(await signedIn(env.DB, { roles: [role], subject }))
      expect(reply.status, role).toBe(200)
      expect(Object.keys(reply.body).sort()).toEqual(['groups', 'ok', 'people'])
      expect((reply.body.people as unknown[]).length).toBe(6)
      // One entry, naming the reader by opaque id only, and no row.
      expect(await entriesFor(subject)).toEqual([
        {
          actor: `mail:${subject}`,
          action: 'view_directory',
          target_table: 'people',
          target_id: null,
        },
      ])
    }
  })

  it.each([
    ['the developer, who sees no personal data', ['developer']],
    ['an organiser, who acts in their own group only', ['organiser']],
    [
      'a group safeguarding contact, who acts in their own group only',
      ['group_safeguarding_contact'],
    ],
    ['someone holding both group roles', ['organiser', 'group_safeguarding_contact']],
  ])('refuses %s, and audits nothing', async (_who, roles) => {
    await network()
    const subject = `test-refused-${crypto.randomUUID()}`
    const reply = await call(await signedIn(env.DB, { roles: roles as P4Role[], subject }))
    expect(reply.status).toBe(403)
    expect(reply.body).toMatchObject({ data: { ok: false, error: 'forbidden' } })
    expect(JSON.stringify(reply.body)).not.toContain('Test Ash')
    expect(await entriesFor(subject)).toEqual([])
  })

  it('refuses someone signed out', async () => {
    const reply = await call(null)
    expect(reply.status).toBe(401)
  })

  it('answers 503, and stores nothing, when the data key is not set up', async () => {
    const logs: string[] = []
    vi.spyOn(console, 'error').mockImplementation((line: unknown) => {
      logs.push(String(line))
    })
    const subject = `test-no-key-${crypto.randomUUID()}`
    const reply = await call(await signedIn(env.DB, { roles: ['secretary'], subject }), {
      DATA_KEY: undefined,
    })
    expect(reply.status).toBe(503)
    expect(await entriesFor(subject)).toEqual([])
    expect(reply.body).toEqual({ ok: false, error: 'unavailable' })
    expect(logs).toEqual([JSON.stringify({ code: 'directory_unavailable' })])
  })
})
