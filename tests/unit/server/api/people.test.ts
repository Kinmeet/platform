import { env } from 'cloudflare:test'
import { createApp, createRouter, toWebHandler, type EventHandler } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import adminSignIn from '../../../../server/middleware/10.admin-sign-in'
import listPeople from '../../../../server/api/admin/people/index.get'
import invite from '../../../../server/api/admin/people/index.post'
import onePerson from '../../../../server/api/admin/people/[id]/index.get'
import enrolmentLink from '../../../../server/api/admin/people/[id]/enrolment-link.post'
import suspend from '../../../../server/api/admin/people/[id]/suspend.post'
import reinstate from '../../../../server/api/admin/people/[id]/reinstate.post'
import close from '../../../../server/api/admin/people/[id]/close.post'
import grant from '../../../../server/api/admin/people/[id]/roles.post'
import endRoleRoute from '../../../../server/api/admin/people/[id]/roles/[aid]/end.post'
import listGroupsRoute from '../../../../server/api/admin/groups/index.get'
import createGroupRoute from '../../../../server/api/admin/groups/index.post'
import oneGroup from '../../../../server/api/admin/groups/[id]/index.get'
import setMemberRoute from '../../../../server/api/admin/groups/[id]/members.post'
import removeMemberRoute from '../../../../server/api/admin/groups/[id]/members/[pid]/remove.post'
import renameGroupRoute from '../../../../server/api/admin/groups/[id]/rename.post'
import nestRoute from '../../../../server/api/admin/groups/[id]/parents.post'
import unnestRoute from '../../../../server/api/admin/groups/[id]/parents/[pid]/remove.post'
import { people as peopleTable } from '../../../../server/db/schema/identity'
import { peekEnrolmentLink } from '../../../../server/identity/passkeys/enrolment'
import { createGroup, nestGroup, setMember } from '../../../../server/identity/groups'
import { getPerson, invitePerson } from '../../../../server/identity/people'
import { activeGrants, grantRoleToPerson, grantRoleToTeam } from '../../../../server/identity/roles'
import { startPersonSession } from '../../../../server/utils/auth/sessions'
import { identityStoreFromEnv, type IdentityStore } from '../../../../server/identity/store'
import type { P4Role } from '../../../../shared/privacy/roles'
import { AUTH_ENV, TEST_SUBJECT, cookie, signedIn } from '../utils/auth/signed-in'

// The people and groups admin (#230 part 2, ADR-0016 "Who may do what"), through the real admin
// middleware and routes. Made-up people, addresses and keys only. The audit log can't be
// cleared, so assertions on it look only at ids a test made.
const ORIGIN = 'https://preview.kinmeet.org.uk'
const TEST_DATA_KEY = `v1.${btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))}`
const TEST_BLIND_INDEX_KEY = 'made-up blind index key for tests, 32 chars or more'
const KEYS = { DATA_KEY: TEST_DATA_KEY, BLIND_INDEX_KEY: TEST_BLIND_INDEX_KEY }
const SEEDER = 'mail:test-seeder'

type Reply = Record<string, unknown> & { ok?: boolean; error?: string }

let store: IdentityStore

beforeEach(async () => {
  store = (await identityStoreFromEnv({ DB: env.DB, ...KEYS }))!
  await env.DB.batch([
    env.DB.prepare('DELETE FROM enrolment_links'),
    env.DB.prepare('DELETE FROM role_assignments'),
    env.DB.prepare('DELETE FROM group_members'),
    env.DB.prepare('DELETE FROM group_subgroups'),
    env.DB.prepare('DELETE FROM groups'),
    env.DB.prepare('DELETE FROM people'),
  ])
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => vi.restoreAllMocks())

function app() {
  const router = createRouter()
  const routes: [string, string, EventHandler][] = [
    ['get', '/api/admin/people', listPeople],
    ['post', '/api/admin/people', invite],
    ['get', '/api/admin/people/:id', onePerson],
    ['post', '/api/admin/people/:id/enrolment-link', enrolmentLink],
    ['post', '/api/admin/people/:id/suspend', suspend],
    ['post', '/api/admin/people/:id/reinstate', reinstate],
    ['post', '/api/admin/people/:id/close', close],
    ['post', '/api/admin/people/:id/roles', grant],
    ['post', '/api/admin/people/:id/roles/:aid/end', endRoleRoute],
    ['get', '/api/admin/groups', listGroupsRoute],
    ['post', '/api/admin/groups', createGroupRoute],
    ['get', '/api/admin/groups/:id', oneGroup],
    ['post', '/api/admin/groups/:id/members', setMemberRoute],
    ['post', '/api/admin/groups/:id/members/:pid/remove', removeMemberRoute],
    ['post', '/api/admin/groups/:id/rename', renameGroupRoute],
    ['post', '/api/admin/groups/:id/parents', nestRoute],
    ['post', '/api/admin/groups/:id/parents/:pid/remove', unnestRoute],
  ]
  for (const [method, path, handler] of routes)
    (router[method as 'get'] as (path: string, handler: EventHandler) => void)(path, handler)
  const instance = createApp()
  instance.use(adminSignIn)
  instance.use(router)
  return toWebHandler(instance)
}

async function call(
  method: string,
  path: string,
  { body, session, keys = true }: { body?: unknown; session?: string; keys?: boolean } = {},
) {
  const headers: Record<string, string> = { Origin: ORIGIN }
  if (session) headers.Cookie = cookie(session)
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await app()(
    new Request(`${ORIGIN}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    {
      cloudflare: {
        env: {
          DB: env.DB,
          SITE_ORIGIN: ORIGIN,
          KINMEET_ENV: 'staging',
          ...AUTH_ENV,
          ...(keys ? KEYS : {}),
        },
      },
    },
  )
  const text = await response.text()
  const parsed = (text ? JSON.parse(text) : null) as Reply & { data?: Reply }
  // h3 puts a thrown error's data under `data`; a returned body is the reply itself.
  return { status: response.status, body: parsed?.data ?? parsed }
}

const as = (roles: P4Role[], fresh = true) => signedIn(env.DB, { roles, fresh })

async function person(kind: 'managed' | 'own_email' = 'managed', name = 'Test Volunteer') {
  return kind === 'managed'
    ? invitePerson(
        store,
        {
          kind,
          callName: name,
          mailbox: name.toLowerCase().replace(/\s+/g, '.'),
          domain: 'example.org',
        },
        SEEDER,
      )
    : invitePerson(store, { kind, callName: name, address: 'test.helper@example.com' }, SEEDER)
}

async function audited(targetId: string | null, action: string): Promise<number> {
  const row = await env.DB.prepare(
    `SELECT count(*) AS n FROM audit_log WHERE action = ? AND target_id IS ?`,
  )
    .bind(action, targetId)
    .first<{ n: number }>()
  return row?.n ?? 0
}

describe('the list of people', () => {
  it('needs a sign-in', async () => {
    expect((await call('GET', '/api/admin/people')).status).toBe(401)
  })

  it('is refused to a role without people.read', async () => {
    for (const role of ['treasurer', 'developer', 'chair', 'organiser'] as P4Role[]) {
      const reply = await call('GET', '/api/admin/people', { session: await as([role]) })
      expect(reply.status).toBe(403)
      expect(reply.body.error).toBe('forbidden')
    }
  })

  it('fails closed when the keys are not set up', async () => {
    const reply = await call('GET', '/api/admin/people', {
      session: await as(['secretary']),
      keys: false,
    })
    expect(reply.status).toBe(503)
  })

  it('shows community names, kinds, roles and groups, never an own-email address, and is audited', async () => {
    const managed = await person('managed', 'Test Organiser')
    await person('own_email', 'Test Helper')
    const leeds = await createGroup(
      store,
      { kind: 'local_group', slug: 'sample', name: 'Sample Group' },
      SEEDER,
    )
    await grantRoleToPerson(store, managed, { role: 'organiser', scopeGroupId: leeds }, SEEDER)
    const before = await audited(null, 'view_people')

    const reply = await call('GET', '/api/admin/people', {
      session: await as(['central_team'], false),
    })
    expect(reply.status).toBe(200)
    const people = reply.body.people as {
      callName: string
      kind: string
      mailbox: string | null
      roles: { role: string; groupId: string | null }[]
    }[]
    expect(people.map((p) => p.callName)).toEqual(['Test Helper', 'Test Organiser'])
    expect(people[1]).toMatchObject({ kind: 'managed', mailbox: 'test.organiser' })
    expect(people[1]!.roles).toEqual([
      expect.objectContaining({ role: 'organiser', groupId: leeds }),
    ])
    expect(JSON.stringify(reply.body)).not.toContain('test.helper@example.com')
    expect(reply.body.groups).toEqual([
      { id: leeds, kind: 'local_group', slug: 'sample', name: 'Sample Group' },
    ])
    expect(await audited(null, 'view_people')).toBe(before + 1)
  })

  it('opens one person, audited, and says whether they have a passkey', async () => {
    const id = await person()
    const reply = await call('GET', `/api/admin/people/${id}`, { session: await as(['trustee']) })
    expect(reply.status).toBe(200)
    expect(reply.body).toMatchObject({ passkey: false, person: { id, status: 'invited' } })
    expect(await audited(id, 'view_person')).toBe(1)
    const missing = await call('GET', `/api/admin/people/${crypto.randomUUID()}`, {
      session: await as(['trustee']),
    })
    expect(missing.status).toBe(404)
  })
})

describe('adding a person', () => {
  it('adds an own-email account without a fresh passkey, and audits it', async () => {
    const reply = await call('POST', '/api/admin/people', {
      session: await as(['secretary'], false),
      body: { kind: 'own_email', callName: 'Test Helper', address: 'test.helper@example.com' },
    })
    expect(reply.status).toBe(200)
    expect(reply.body.link).toBeNull()
    const id = reply.body.id as string
    expect((await getPerson(store, id))?.status).toBe('invited')
    expect(await audited(id, 'invite_person')).toBe(1)
  })

  it('adds a managed account with a one-time enrolment link, which needs a fresh passkey', async () => {
    const body = { kind: 'managed', callName: 'Test Organiser', mailbox: 'test.organiser' }
    const stale = await call('POST', '/api/admin/people', {
      session: await as(['secretary'], false),
      body,
    })
    expect(stale.status).toBe(403)
    expect(stale.body.error).toBe('step_up_required')
    // Refused before anything is stored.
    expect(await store.db.select().from(peopleTable)).toEqual([])

    const reply = await call('POST', '/api/admin/people', {
      session: await as(['secretary']),
      body,
    })
    expect(reply.status).toBe(200)
    const id = reply.body.id as string
    const link = reply.body.link as { url: string; expiresAt: number }
    expect(link.url).toMatch(new RegExp(`^${ORIGIN}/passkey/enrol#[A-Za-z0-9_-]{32,}$`))
    const token = link.url.split('#')[1]
    expect(await peekEnrolmentLink(store, token, Math.floor(Date.now() / 1000))).toEqual({
      personId: id,
      kind: 'first',
    })
    expect(await audited(id, 'invite_person')).toBe(1)
    expect(await audited(id, 'issue_enrolment_link')).toBe(1)
  })

  it('is refused without people.invite, and with a bad body or a taken mailbox', async () => {
    const denied = await call('POST', '/api/admin/people', {
      session: await as(['central_team']),
      body: { kind: 'own_email', callName: 'Test Helper', address: 'test.helper@example.com' },
    })
    expect(denied.status).toBe(403)
    expect(denied.body.error).toBe('forbidden')

    const bad = await call('POST', '/api/admin/people', {
      session: await as(['secretary']),
      body: { kind: 'someone', callName: 'Test' },
    })
    expect(bad.status).toBe(400)
    expect(bad.body.error).toBe('invalid')

    await person('managed', 'Test Organiser')
    const taken = await call('POST', '/api/admin/people', {
      session: await as(['secretary']),
      body: { kind: 'managed', callName: 'Another Test', mailbox: 'test.organiser' },
    })
    expect(taken.status).toBe(409)
    expect(['address_taken', 'mailbox_taken']).toContain(taken.body.error)

    const reserved = await call('POST', '/api/admin/people', {
      session: await as(['secretary']),
      body: { kind: 'managed', callName: 'Test Admin', mailbox: 'admin' },
    })
    expect(reserved.status).toBe(400)
    expect(reserved.body.error).toBe('mailbox_invalid')
  })
})

describe('enrolment links', () => {
  it('issues a fresh link for a managed account, needs a fresh passkey, and is audited', async () => {
    const id = await person()
    const stale = await call('POST', `/api/admin/people/${id}/enrolment-link`, {
      session: await as(['trustee'], false),
    })
    expect(stale.body.error).toBe('step_up_required')
    const denied = await call('POST', `/api/admin/people/${id}/enrolment-link`, {
      session: await as(['central_team']),
    })
    expect(denied.body.error).toBe('forbidden')

    const reply = await call('POST', `/api/admin/people/${id}/enrolment-link`, {
      session: await as(['trustee']),
    })
    expect(reply.status).toBe(200)
    expect((reply.body.link as { url: string }).url).toContain('/passkey/enrol#')
    expect(await audited(id, 'issue_enrolment_link')).toBe(1)
  })

  it('refuses an own-email account, and the safeguarding lead without a second person', async () => {
    const helper = await person('own_email')
    const own = await call('POST', `/api/admin/people/${helper}/enrolment-link`, {
      session: await as(['secretary']),
    })
    expect(own.status).toBe(400)
    expect(own.body.error).toBe('enrolment_not_for_own_email')

    const lead = await person('managed', 'Test Lead')
    await grantRoleToPerson(
      store,
      lead,
      { role: 'safeguarding_lead', confirmedBy: 'mail:test-deputy' },
      SEEDER,
    )
    const alone = await call('POST', `/api/admin/people/${lead}/enrolment-link`, {
      session: await as(['secretary']),
    })
    expect(alone.status).toBe(403)
    expect(alone.body.error).toBe('two_people_required')
  })
})

describe('suspending, reinstating and closing', () => {
  it('lets only people.suspend suspend, with a fresh passkey, and reinstate', async () => {
    const id = await person()
    const denied = await call('POST', `/api/admin/people/${id}/suspend`, {
      session: await as(['secretary']),
    })
    expect(denied.body.error).toBe('forbidden')
    const stale = await call('POST', `/api/admin/people/${id}/suspend`, {
      session: await as(['safeguarding_lead'], false),
    })
    expect(stale.body.error).toBe('step_up_required')

    const done = await call('POST', `/api/admin/people/${id}/suspend`, {
      session: await as(['safeguarding_lead']),
    })
    expect(done.status).toBe(200)
    expect((await getPerson(store, id))?.status).toBe('suspended')
    expect(await audited(id, 'suspend_person')).toBe(1)

    const back = await call('POST', `/api/admin/people/${id}/reinstate`, {
      session: await as(['safeguarding_lead']),
    })
    expect(back.status).toBe(200)
    expect((await getPerson(store, id))?.status).toBe('active')
    expect(await audited(id, 'reinstate_person')).toBe(1)
  })

  it('refuses to suspend the safeguarding lead without a second person', async () => {
    const lead = await person('managed', 'Test Lead')
    await grantRoleToPerson(
      store,
      lead,
      { role: 'safeguarding_lead', confirmedBy: 'mail:test-deputy' },
      SEEDER,
    )
    const reply = await call('POST', `/api/admin/people/${lead}/suspend`, {
      session: await as(['safeguarding_lead']),
    })
    expect(reply.status).toBe(403)
    expect(reply.body.error).toBe('two_people_required')
    expect((await getPerson(store, lead))?.status).toBe('invited')
  })

  it('closes an account and ends its roles, with a fresh passkey', async () => {
    const id = await person()
    await grantRoleToPerson(store, id, { role: 'central_team' }, SEEDER)
    const denied = await call('POST', `/api/admin/people/${id}/close`, {
      session: await as(['safeguarding_lead']),
    })
    expect(denied.body.error).toBe('forbidden')
    const stale = await call('POST', `/api/admin/people/${id}/close`, {
      session: await as(['trustee'], false),
    })
    expect(stale.body.error).toBe('step_up_required')

    const done = await call('POST', `/api/admin/people/${id}/close`, {
      session: await as(['trustee']),
    })
    expect(done.status).toBe(200)
    expect((await getPerson(store, id))?.status).toBe('closed')
    expect(await activeGrants(store, id)).toEqual([])
    expect(await audited(id, 'close_person')).toBe(1)
  })

  it('refuses any of these on your own account', async () => {
    const self = await invitePerson(
      store,
      {
        kind: 'managed',
        callName: 'Test Self',
        mailbox: 'test.self',
        domain: 'example.org',
        oidcSub: TEST_SUBJECT,
      },
      SEEDER,
    )
    const session = await as(['secretary', 'safeguarding_lead', 'trustee'])
    for (const action of ['suspend', 'close', 'enrolment-link']) {
      const reply = await call('POST', `/api/admin/people/${self}/${action}`, { session })
      expect(reply.status).toBe(403)
      expect(reply.body.error).toBe('own_account')
    }
    const role = await call('POST', `/api/admin/people/${self}/roles`, {
      session,
      body: { role: 'central_team' },
    })
    expect(role.body.error).toBe('own_account')
  })
})

describe('the safeguarding lead through the safeguarding team (Nadia, #356)', () => {
  // A lead who holds the role only through the team, with no direct assignment, which
  // `endAllRoles` and `endRole` would not see.
  async function teamLead() {
    const team = await createGroup(
      store,
      { kind: 'team', slug: 'safeguarding', name: 'Sample Safeguarding Team' },
      SEEDER,
    )
    await grantRoleToTeam(
      store,
      team,
      { role: 'safeguarding_lead', confirmedBy: 'mail:test-deputy' },
      SEEDER,
    )
    const lead = await person('managed', 'Test Team Lead')
    await setMember(store, team, lead, 'member', SEEDER, {
      roleGrant: true,
      confirmedBy: 'mail:test-deputy',
    })
    expect(await activeGrants(store, lead)).toEqual([{ role: 'safeguarding_lead', groupId: null }])
    return lead
  }

  it('refuses closing them without a second person', async () => {
    const lead = await teamLead()
    const reply = await call('POST', `/api/admin/people/${lead}/close`, {
      session: await as(['trustee']),
    })
    expect(reply.status).toBe(403)
    expect(reply.body.error).toBe('two_people_required')
    expect((await getPerson(store, lead))?.status).toBe('invited')
    expect(await activeGrants(store, lead)).toEqual([{ role: 'safeguarding_lead', groupId: null }])
    expect(await audited(lead, 'close_person')).toBe(0)
  })

  it('refuses suspending them, or making them a passkey link, without a second person', async () => {
    const lead = await teamLead()
    const suspended = await call('POST', `/api/admin/people/${lead}/suspend`, {
      session: await as(['safeguarding_lead']),
    })
    expect(suspended.status).toBe(403)
    expect(suspended.body.error).toBe('two_people_required')
    expect((await getPerson(store, lead))?.status).toBe('invited')
    const link = await call('POST', `/api/admin/people/${lead}/enrolment-link`, {
      session: await as(['secretary']),
    })
    expect(link.status).toBe(403)
    expect(link.body.error).toBe('two_people_required')
    expect(await audited(lead, 'issue_enrolment_link')).toBe(0)
  })

  it('refuses giving or ending their other roles without a second person', async () => {
    const lead = await teamLead()
    const given = await call('POST', `/api/admin/people/${lead}/roles`, {
      session: await as(['secretary']),
      body: { role: 'central_team' },
    })
    expect(given.status).toBe(403)
    expect(given.body.error).toBe('two_people_required')
    expect(await activeGrants(store, lead)).toEqual([{ role: 'safeguarding_lead', groupId: null }])

    const held = await grantRoleToPerson(store, lead, { role: 'central_team' }, SEEDER)
    const ended = await call('POST', `/api/admin/people/${lead}/roles/${held}/end`, {
      session: await as(['secretary']),
    })
    expect(ended.status).toBe(403)
    expect(ended.body.error).toBe('two_people_required')
    expect((await activeGrants(store, lead)).map((grant) => grant.role).sort()).toEqual([
      'central_team',
      'safeguarding_lead',
    ])
    expect(await audited(held, 'end_role')).toBe(0)
  })
})

describe('roles', () => {
  it('grants and ends a role, with a fresh passkey, audited', async () => {
    const id = await person()
    const denied = await call('POST', `/api/admin/people/${id}/roles`, {
      session: await as(['central_team']),
      body: { role: 'central_team' },
    })
    expect(denied.body.error).toBe('forbidden')
    const stale = await call('POST', `/api/admin/people/${id}/roles`, {
      session: await as(['secretary'], false),
      body: { role: 'central_team' },
    })
    expect(stale.body.error).toBe('step_up_required')

    const granted = await call('POST', `/api/admin/people/${id}/roles`, {
      session: await as(['secretary']),
      body: { role: 'central_team' },
    })
    expect(granted.status).toBe(200)
    const assignment = granted.body.id as string
    expect(await activeGrants(store, id)).toEqual([{ role: 'central_team', groupId: null }])
    expect(await audited(assignment, 'grant_role')).toBe(1)

    const ended = await call('POST', `/api/admin/people/${id}/roles/${assignment}/end`, {
      session: await as(['secretary']),
    })
    expect(ended.status).toBe(200)
    expect(await activeGrants(store, id)).toEqual([])
    expect(await audited(assignment, 'end_role')).toBe(1)

    const again = await call('POST', `/api/admin/people/${id}/roles/${assignment}/end`, {
      session: await as(['secretary']),
    })
    expect(again.status).toBe(404)
  })

  it('gives an own-email account the helper role in one group, and nothing managed-only (#231)', async () => {
    const id = await person('own_email')
    const group = await createGroup(
      store,
      { kind: 'local_group', slug: 'sample', name: 'Sample Group' },
      SEEDER,
    )
    const session = await as(['secretary'])
    const managedOnly = await call('POST', `/api/admin/people/${id}/roles`, {
      session,
      body: { role: 'central_team' },
    })
    expect(managedOnly.status).toBe(400)
    expect(managedOnly.body.error).toBe('role_not_for_own_email')
    const unscoped = await call('POST', `/api/admin/people/${id}/roles`, {
      session,
      body: { role: 'helper' },
    })
    expect(unscoped.body.error).toBe('role_needs_scope')
    const helper = await call('POST', `/api/admin/people/${id}/roles`, {
      session,
      body: { role: 'helper', scopeGroupId: group },
    })
    expect(helper.status).toBe(200)
    expect(await activeGrants(store, id)).toEqual([{ role: 'helper', groupId: group }])
  })

  it('scopes a local-group role to a group, and refuses one without', async () => {
    const id = await person()
    const group = await createGroup(
      store,
      { kind: 'local_group', slug: 'sample', name: 'Sample Group' },
      SEEDER,
    )
    const session = await as(['trustee'])
    const unscoped = await call('POST', `/api/admin/people/${id}/roles`, {
      session,
      body: { role: 'organiser', approvalRef: 'Board meeting 12 January 2027, item 4' },
    })
    expect(unscoped.status).toBe(400)
    expect(unscoped.body.error).toBe('role_needs_scope')
    // F4: an organiser appointment needs a reference to the board's approval.
    const unapproved = await call('POST', `/api/admin/people/${id}/roles`, {
      session,
      body: { role: 'organiser', scopeGroupId: group },
    })
    expect(unapproved.status).toBe(400)
    expect(unapproved.body.error).toBe('approval_required')
    const address = await call('POST', `/api/admin/people/${id}/roles`, {
      session,
      body: { role: 'organiser', scopeGroupId: group, approvalRef: 'test@example.org' },
    })
    expect(address.body.error).toBe('approval_required')
    expect(await activeGrants(store, id)).toEqual([])

    const scoped = await call('POST', `/api/admin/people/${id}/roles`, {
      session,
      body: {
        role: 'organiser',
        scopeGroupId: group,
        approvalRef: '  Board meeting 12 January 2027,   item 4 ',
      },
    })
    expect(scoped.status).toBe(200)
    expect(await activeGrants(store, id)).toEqual([{ role: 'organiser', groupId: group }])
    const listed = await call('GET', `/api/admin/people/${id}`, { session })
    expect((listed.body.person as { roles: unknown[] }).roles).toEqual([
      expect.objectContaining({
        role: 'organiser',
        approvalRef: 'Board meeting 12 January 2027, item 4',
      }),
    ])
  })

  it("refuses an unknown role, the lead role without a second person, and a role on someone else's assignment id", async () => {
    const id = await person()
    const other = await person('managed', 'Test Other')
    const session = await as(['secretary'])
    expect(
      (await call('POST', `/api/admin/people/${id}/roles`, { session, body: { role: 'owner' } }))
        .body.error,
    ).toBe('role_unknown')
    // A secretary doesn't hold the lead's permissions, so can't give them.
    expect(
      (
        await call('POST', `/api/admin/people/${id}/roles`, {
          session,
          body: { role: 'safeguarding_lead' },
        })
      ).body.error,
    ).toBe('role_beyond_granter')
    // Someone who holds them still needs a second person.
    expect(
      (
        await call('POST', `/api/admin/people/${id}/roles`, {
          session: await as(['secretary', 'safeguarding_lead']),
          body: { role: 'safeguarding_lead' },
        })
      ).body.error,
    ).toBe('two_people_required')
    const theirs = await grantRoleToPerson(store, other, { role: 'central_team' }, SEEDER)
    const reply = await call('POST', `/api/admin/people/${id}/roles/${theirs}/end`, { session })
    expect(reply.status).toBe(404)
    expect(await activeGrants(store, other)).toEqual([{ role: 'central_team', groupId: null }])
  })
})

describe('board appointments and what a granter holds', () => {
  it('needs board approval for officer roles, and refuses a role beyond the granter', async () => {
    const id = await person()
    const approvalRef = 'Board meeting 12 January 2027, item 4'
    for (const role of ['trustee', 'chair', 'treasurer', 'secretary']) {
      const unapproved = await call('POST', `/api/admin/people/${id}/roles`, {
        session: await as(['secretary', 'trustee', 'chair']),
        body: { role },
      })
      expect(unapproved.status).toBe(400)
      expect(unapproved.body.error).toBe('approval_required')
    }
    // A secretary who isn't a trustee can't make someone a trustee, even with an approval.
    const beyond = await call('POST', `/api/admin/people/${id}/roles`, {
      session: await as(['secretary']),
      body: { role: 'trustee', approvalRef },
    })
    expect(beyond.status).toBe(403)
    expect(beyond.body.error).toBe('role_beyond_granter')
    // Nor give the developer's role, which needs no approval.
    const developer = await call('POST', `/api/admin/people/${id}/roles`, {
      session: await as(['trustee']),
      body: { role: 'developer' },
    })
    expect(developer.body.error).toBe('role_beyond_granter')
    expect(await activeGrants(store, id)).toEqual([])

    const done = await call('POST', `/api/admin/people/${id}/roles`, {
      session: await as(['secretary', 'trustee']),
      body: { role: 'trustee', approvalRef },
    })
    expect(done.status).toBe(200)
    expect(await activeGrants(store, id)).toEqual([{ role: 'trustee', groupId: null }])
  })

  it('refuses ending a role beyond the granter, as with giving one (Theo, #356)', async () => {
    const id = await person()
    const held = await grantRoleToPerson(store, id, { role: 'developer' }, SEEDER)
    const reply = await call('POST', `/api/admin/people/${id}/roles/${held}/end`, {
      session: await as(['secretary']),
    })
    expect(reply.status).toBe(403)
    expect(reply.body.error).toBe('role_beyond_granter')
    expect(await activeGrants(store, id)).toEqual([{ role: 'developer', groupId: null }])
    expect(await audited(held, 'end_role')).toBe(0)
  })
})

describe('your own account, as a mail session and as a platform session', () => {
  /** A platform session for a person holding these roles directly, fresh. */
  async function platform(roles: P4Role[]): Promise<{ session: string; self: string }> {
    const self = await invitePerson(
      store,
      { kind: 'managed', callName: 'Test Self', mailbox: 'test.self', domain: 'example.org' },
      SEEDER,
    )
    for (const role of roles)
      await grantRoleToPerson(store, self, { role, confirmedBy: 'mail:test-deputy' }, SEEDER)
    const { token } = await startPersonSession(env.DB, {
      personId: self,
      kind: 'managed',
      now: Math.floor(Date.now() / 1000),
    })
    return { session: token, self }
  }

  /** A Kinmeet mail session matched to a person by `oidc_sub`. */
  async function mail(roles: P4Role[]): Promise<{ session: string; self: string }> {
    const self = await invitePerson(
      store,
      {
        kind: 'managed',
        callName: 'Test Self',
        mailbox: 'test.self',
        domain: 'example.org',
        oidcSub: TEST_SUBJECT,
      },
      SEEDER,
    )
    return { session: await as(roles), self }
  }

  const roles: P4Role[] = ['secretary', 'central_team', 'trustee', 'safeguarding_lead']

  for (const [kind, signIn] of [
    ['mail', mail],
    ['platform', platform],
  ] as const) {
    it(`refuses joining and leaving a team that carries roles, ending your own role and reinstating yourself (${kind})`, async () => {
      const { session, self } = await signIn(roles)
      const team = await createGroup(
        store,
        { kind: 'team', slug: 'central', name: 'Sample Central Team' },
        SEEDER,
      )
      await grantRoleToTeam(store, team, { role: 'central_team' }, SEEDER)

      const join = await call('POST', `/api/admin/groups/${team}/members`, {
        session,
        body: { personId: self, role: 'member' },
      })
      expect(join.status).toBe(403)
      expect(join.body.error).toBe('own_account')

      await env.DB.prepare(
        `INSERT INTO group_members (group_id, person_id, role, added_at, added_by)
         VALUES (?, ?, 'member', 1, 'mail:test-seeder')`,
      )
        .bind(team, self)
        .run()
      const leave = await call('POST', `/api/admin/groups/${team}/members/${self}/remove`, {
        session,
      })
      expect(leave.body.error).toBe('own_account')

      const own = await grantRoleToPerson(store, self, { role: 'treasurer' }, SEEDER)
      const end = await call('POST', `/api/admin/people/${self}/roles/${own}/end`, { session })
      expect(end.body.error).toBe('own_account')

      const reinstate = await call('POST', `/api/admin/people/${self}/reinstate`, { session })
      expect(reinstate.status).toBe(403)
      expect(reinstate.body.error).toBe('own_account')
    })
  }
})

describe('groups', () => {
  it('creates a group with groups.manage, audited, and refuses without it', async () => {
    const denied = await call('POST', '/api/admin/groups', {
      session: await as(['trustee']),
      body: { kind: 'local_group', slug: 'sample', name: 'Sample Group' },
    })
    expect(denied.body.error).toBe('forbidden')
    const made = await call('POST', '/api/admin/groups', {
      session: await as(['central_team'], false),
      body: { kind: 'local_group', slug: 'sample', name: 'Sample Group' },
    })
    expect(made.status).toBe(200)
    const id = made.body.id as string
    expect(await audited(id, 'create_group')).toBe(1)
    const taken = await call('POST', '/api/admin/groups', {
      session: await as(['central_team']),
      body: { kind: 'team', slug: 'sample', name: 'Sample Team' },
    })
    expect(taken.status).toBe(409)
    const list = await call('GET', '/api/admin/groups', { session: await as(['central_team']) })
    expect(list.body.groups).toEqual([
      {
        id,
        kind: 'local_group',
        slug: 'sample',
        name: 'Sample Group',
        parentIds: [],
        memberCount: 0,
        managerCount: 0,
      },
    ])
  })

  it('adds and removes members of a group that carries no roles, without a fresh passkey', async () => {
    const group = await createGroup(
      store,
      { kind: 'local_group', slug: 'sample', name: 'Sample Group' },
      SEEDER,
    )
    const id = await person()
    const session = await as(['central_team'], false)
    const added = await call('POST', `/api/admin/groups/${group}/members`, {
      session,
      body: { personId: id, role: 'manager' },
    })
    expect(added.status).toBe(200)
    expect(await audited(`${group}/${id}`, 'set_group_member')).toBe(1)
    const view = await call('GET', `/api/admin/groups/${group}`, { session })
    expect(view.body.members).toEqual([
      { id, callName: 'Test Volunteer', status: 'invited', kind: 'managed', role: 'manager' },
    ])
    expect(await audited(group, 'view_group')).toBe(1)

    const removed = await call('POST', `/api/admin/groups/${group}/members/${id}/remove`, {
      session,
    })
    expect(removed.status).toBe(200)
    expect(await audited(`${group}/${id}`, 'remove_group_member')).toBe(1)
    const gone = await call('POST', `/api/admin/groups/${group}/members/${id}/remove`, { session })
    expect(gone.status).toBe(404)
  })

  it('treats joining a team that carries roles as a role grant', async () => {
    const team = await createGroup(
      store,
      { kind: 'team', slug: 'central', name: 'Sample Central Team' },
      SEEDER,
    )
    await grantRoleToTeam(store, team, { role: 'central_team' }, SEEDER)
    const id = await person()
    const body = { personId: id, role: 'member' }

    const manager = await call('POST', `/api/admin/groups/${team}/members`, {
      session: await as(['central_team']),
      body,
    })
    expect(manager.status).toBe(403)
    expect(manager.body.error).toBe('membership_is_role_grant')
    const stale = await call('POST', `/api/admin/groups/${team}/members`, {
      session: await as(['secretary'], false),
      body,
    })
    expect(stale.body.error).toBe('step_up_required')
    const done = await call('POST', `/api/admin/groups/${team}/members`, {
      session: await as(['secretary']),
      body,
    })
    expect(done.status).toBe(200)
    expect(await activeGrants(store, id)).toEqual([{ role: 'central_team', groupId: null }])
  })

  it('refuses joining or leaving a team whose roles reach further than the granter', async () => {
    const team = await createGroup(
      store,
      { kind: 'team', slug: 'developers', name: 'Sample Developers' },
      SEEDER,
    )
    await grantRoleToTeam(store, team, { role: 'developer' }, SEEDER)
    const id = await person()
    const join = await call('POST', `/api/admin/groups/${team}/members`, {
      session: await as(['secretary']),
      body: { personId: id, role: 'member' },
    })
    expect(join.status).toBe(403)
    expect(join.body.error).toBe('role_beyond_granter')
    expect(await activeGrants(store, id)).toEqual([])
  })

  it('refuses leaving a team whose roles reach further than the granter (Kit, #356)', async () => {
    const team = await createGroup(
      store,
      { kind: 'team', slug: 'developers', name: 'Sample Developers' },
      SEEDER,
    )
    await grantRoleToTeam(store, team, { role: 'developer' }, SEEDER)
    const id = await person()
    await setMember(store, team, id, 'member', SEEDER, { roleGrant: true })
    // A secretary manages groups and gives roles, but doesn't hold the developer's system.health.
    // (A trustee, as first suggested, is refused earlier: it lacks groups.manage.)
    const leave = await call('POST', `/api/admin/groups/${team}/members/${id}/remove`, {
      session: await as(['secretary']),
    })
    expect(leave.status).toBe(403)
    expect(leave.body.error).toBe('role_beyond_granter')
    expect(await activeGrants(store, id)).toEqual([{ role: 'developer', groupId: null }])
    expect(await audited(`${team}/${id}`, 'remove_group_member')).toBe(0)
  })

  it('refuses joining a team that carries a role needing board approval (F4)', async () => {
    const group = await createGroup(
      store,
      { kind: 'local_group', slug: 'sample', name: 'Sample Group' },
      SEEDER,
    )
    const team = await createGroup(
      store,
      { kind: 'team', slug: 'organisers', name: 'Sample Organisers' },
      SEEDER,
    )
    await grantRoleToTeam(store, team, { role: 'organiser', scopeGroupId: group }, SEEDER)
    const id = await person()
    const reply = await call('POST', `/api/admin/groups/${team}/members`, {
      session: await as(['secretary']),
      body: { personId: id, role: 'member' },
    })
    expect(reply.status).toBe(400)
    expect(reply.body.error).toBe('approval_required')
    expect(await activeGrants(store, id)).toEqual([])
  })

  it('refuses an unknown group or person, and a closed person', async () => {
    const group = await createGroup(
      store,
      { kind: 'local_group', slug: 'sample', name: 'Sample Group' },
      SEEDER,
    )
    const session = await as(['central_team'])
    const nobody = await call('POST', `/api/admin/groups/${group}/members`, {
      session,
      body: { personId: crypto.randomUUID(), role: 'member' },
    })
    expect(nobody.status).toBe(404)
    const missing = await call('GET', `/api/admin/groups/${crypto.randomUUID()}`, { session })
    expect(missing.status).toBe(404)
    const id = await person()
    await env.DB.prepare(`UPDATE people SET status = 'closed', closed_at = 1 WHERE id = ?`)
      .bind(id)
      .run()
    const closed = await call('POST', `/api/admin/groups/${group}/members`, {
      session,
      body: { personId: id, role: 'member' },
    })
    expect(closed.status).toBe(409)
    expect(closed.body.error).toBe('person_closed')
  })
})

describe('naming and nesting groups (#395)', () => {
  const sampleGroup = (slug = 'sample', name = 'Sample Group') =>
    createGroup(store, { kind: 'local_group', slug, name }, SEEDER)
  const sampleTeam = (slug = 'volunteers', name = 'Sample Volunteers') =>
    createGroup(store, { kind: 'team', slug, name }, SEEDER)

  it('lists counts of people and managers, and where each group sits, without auditing', async () => {
    const group = await sampleGroup()
    const team = await sampleTeam()
    const none = { roleGrant: false }
    await setMember(store, group, await person('managed', 'Test Manager'), 'manager', SEEDER, none)
    await setMember(store, group, await person('managed', 'Test Member'), 'member', SEEDER, none)
    await nestGroup(store, team, group, SEEDER, none)
    const list = await call('GET', '/api/admin/groups', { session: await as(['central_team']) })
    const rows = list.body.groups as { id: string }[]
    expect(rows.find((row) => row.id === group)).toMatchObject({
      parentIds: [team],
      memberCount: 2,
      managerCount: 1,
    })
    expect(rows.find((row) => row.id === team)).toMatchObject({
      parentIds: [],
      memberCount: 0,
      managerCount: 0,
    })
    expect(await audited(group, 'view_group')).toBe(0)
  })

  it('renames a group with groups.manage, audited, and refuses without it or with a bad name', async () => {
    const group = await sampleGroup()
    const denied = await call('POST', `/api/admin/groups/${group}/rename`, {
      session: await as(['trustee']),
      body: { name: 'Sample Group Renamed' },
    })
    expect(denied.body.error).toBe('forbidden')
    const session = await as(['central_team'], false)
    const blank = await call('POST', `/api/admin/groups/${group}/rename`, {
      session,
      body: { name: '   ' },
    })
    expect(blank.status).toBe(400)
    expect(blank.body.error).toBe('group_name_invalid')
    expect(await audited(group, 'rename_group')).toBe(0)
    const done = await call('POST', `/api/admin/groups/${group}/rename`, {
      session,
      body: { name: '  Sample   Group Renamed ' },
    })
    expect(done.status).toBe(200)
    expect(await audited(group, 'rename_group')).toBe(1)
    // The same name again changes nothing, so no second audit entry (Theo, #409).
    const same = await call('POST', `/api/admin/groups/${group}/rename`, {
      session,
      body: { name: 'Sample Group Renamed' },
    })
    expect(same.status).toBe(200)
    expect(await audited(group, 'rename_group')).toBe(1)
    const view = await call('GET', `/api/admin/groups/${group}`, { session })
    expect(view.body.group).toMatchObject({ name: 'Sample Group Renamed', slug: 'sample' })
    const missing = await call('POST', `/api/admin/groups/${crypto.randomUUID()}/rename`, {
      session,
      body: { name: 'Sample Nowhere' },
    })
    expect(missing.status).toBe(404)
  })

  it('puts a group inside a team that gives no roles and takes it out, audited', async () => {
    const group = await sampleGroup()
    const team = await sampleTeam()
    const session = await as(['central_team'], false)
    const nested = await call('POST', `/api/admin/groups/${group}/parents`, {
      session,
      body: { parentId: team },
    })
    expect(nested.status).toBe(200)
    expect(await audited(`${team}/${group}`, 'nest_group')).toBe(1)
    // Again: already inside, so nothing is written and no second audit entry (Nadia, #409).
    const twice = await call('POST', `/api/admin/groups/${group}/parents`, {
      session,
      body: { parentId: team },
    })
    expect(twice.status).toBe(200)
    expect(await audited(`${team}/${group}`, 'nest_group')).toBe(1)
    const view = await call('GET', `/api/admin/groups/${group}`, { session })
    expect(view.body.parents).toEqual([{ id: team, kind: 'team', name: 'Sample Volunteers' }])
    expect(view.body.subgroups).toEqual([])
    expect(view.body.approvalRequired).toBe(false)
    const teamView = await call('GET', `/api/admin/groups/${team}`, { session })
    expect(teamView.body.subgroups).toEqual([
      { id: group, kind: 'local_group', name: 'Sample Group' },
    ])

    const out = await call('POST', `/api/admin/groups/${group}/parents/${team}/remove`, { session })
    expect(out.status).toBe(200)
    expect(await audited(`${team}/${group}`, 'unnest_group')).toBe(1)
    const again = await call('POST', `/api/admin/groups/${group}/parents/${team}/remove`, {
      session,
    })
    expect(again.status).toBe(404)
    expect(await audited(`${team}/${group}`, 'unnest_group')).toBe(1)
  })

  it('refuses nesting without groups.manage, into itself, into a loop or into nothing', async () => {
    const group = await sampleGroup()
    const team = await sampleTeam()
    const denied = await call('POST', `/api/admin/groups/${group}/parents`, {
      session: await as(['trustee']),
      body: { parentId: team },
    })
    expect(denied.body.error).toBe('forbidden')
    const session = await as(['central_team'])
    const itself = await call('POST', `/api/admin/groups/${team}/parents`, {
      session,
      body: { parentId: team },
    })
    expect(itself.status).toBe(409)
    expect(itself.body.error).toBe('group_loop')
    await nestGroup(store, team, group, SEEDER, { roleGrant: false })
    const loop = await call('POST', `/api/admin/groups/${team}/parents`, {
      session,
      body: { parentId: group },
    })
    expect(loop.body.error).toBe('group_loop')
    expect(await audited(`${group}/${team}`, 'nest_group')).toBe(0)
    const unknown = await call('POST', `/api/admin/groups/${group}/parents`, {
      session,
      body: { parentId: crypto.randomUUID() },
    })
    expect(unknown.status).toBe(404)
  })

  it('refuses nesting inside a team whose roles the actor does not hold (#409)', async () => {
    const group = await sampleGroup()
    const team = await sampleTeam('developers', 'Sample Developers')
    await grantRoleToTeam(store, team, { role: 'developer' }, SEEDER)
    const refused = await call('POST', `/api/admin/groups/${group}/parents`, {
      session: await as(['secretary']),
      body: { parentId: team },
    })
    expect(refused.status).toBe(403)
    expect(refused.body.error).toBe('role_beyond_granter')
    expect(await audited(`${team}/${group}`, 'nest_group')).toBe(0)
  })

  it('treats nesting inside a team that gives roles as a role grant to everyone in the group', async () => {
    const group = await sampleGroup()
    const team = await sampleTeam('central', 'Sample Central Team')
    await grantRoleToTeam(store, team, { role: 'central_team' }, SEEDER)
    const id = await person()
    await setMember(store, group, id, 'member', SEEDER, { roleGrant: false })
    const body = { parentId: team }

    const noGrant = await call('POST', `/api/admin/groups/${group}/parents`, {
      session: await as(['central_team']),
      body,
    })
    expect(noGrant.status).toBe(403)
    expect(noGrant.body.error).toBe('membership_is_role_grant')
    const stale = await call('POST', `/api/admin/groups/${group}/parents`, {
      session: await as(['secretary'], false),
      body,
    })
    expect(stale.body.error).toBe('step_up_required')
    expect(await activeGrants(store, id)).toEqual([])

    const done = await call('POST', `/api/admin/groups/${group}/parents`, {
      session: await as(['secretary']),
      body,
    })
    expect(done.status).toBe(200)
    expect(await activeGrants(store, id)).toEqual([{ role: 'central_team', groupId: null }])

    const staleOut = await call('POST', `/api/admin/groups/${group}/parents/${team}/remove`, {
      session: await as(['secretary'], false),
    })
    expect(staleOut.body.error).toBe('step_up_required')
    const out = await call('POST', `/api/admin/groups/${group}/parents/${team}/remove`, {
      session: await as(['secretary']),
    })
    expect(out.status).toBe(200)
    expect(await activeGrants(store, id)).toEqual([])
  })

  it('refuses nesting a group the actor is in inside a team that gives roles, or taking it out', async () => {
    const group = await sampleGroup()
    const team = await sampleTeam('central', 'Sample Central Team')
    await grantRoleToTeam(store, team, { role: 'central_team' }, SEEDER)
    // A Kinmeet mail session matched to this person by `oidc_sub`.
    const self = await invitePerson(
      store,
      {
        kind: 'managed',
        callName: 'Test Self',
        mailbox: 'test.self',
        domain: 'example.org',
        oidcSub: TEST_SUBJECT,
      },
      SEEDER,
    )
    await setMember(store, group, self, 'member', SEEDER, { roleGrant: false })
    const session = await as(['secretary', 'central_team'])
    const reply = await call('POST', `/api/admin/groups/${group}/parents`, {
      session,
      body: { parentId: team },
    })
    expect(reply.status).toBe(403)
    expect(reply.body.error).toBe('own_account')
    expect(await activeGrants(store, self)).toEqual([])

    await nestGroup(store, team, group, SEEDER, { roleGrant: true })
    const out = await call('POST', `/api/admin/groups/${group}/parents/${team}/remove`, {
      session,
    })
    expect(out.body.error).toBe('own_account')
  })

  it('refuses nesting inside a team whose role needs board approval, and says so on the team', async () => {
    const place = await sampleGroup('place', 'Sample Place')
    const group = await sampleGroup()
    const team = await sampleTeam('organisers', 'Sample Organisers')
    await grantRoleToTeam(store, team, { role: 'organiser', scopeGroupId: place }, SEEDER)
    const session = await as(['secretary'])
    const reply = await call('POST', `/api/admin/groups/${group}/parents`, {
      session,
      body: { parentId: team },
    })
    expect(reply.status).toBe(400)
    expect(reply.body.error).toBe('approval_required')
    expect(await audited(`${team}/${group}`, 'nest_group')).toBe(0)
    const view = await call('GET', `/api/admin/groups/${team}`, { session })
    expect(view.body.approvalRequired).toBe(true)
  })
  it('refuses nesting when the board-approved role is on a team further up (#409)', async () => {
    const place = await sampleGroup('place', 'Sample Place')
    const group = await sampleGroup()
    const top = await sampleTeam('organisers', 'Sample Organisers')
    const middle = await sampleTeam('helpers', 'Sample Helpers')
    await grantRoleToTeam(store, top, { role: 'organiser', scopeGroupId: place }, SEEDER)
    await nestGroup(store, top, middle, SEEDER, { roleGrant: true })
    const reply = await call('POST', `/api/admin/groups/${group}/parents`, {
      session: await as(['secretary']),
      body: { parentId: middle },
    })
    expect(reply.status).toBe(400)
    expect(reply.body.error).toBe('approval_required')
    expect(await audited(`${middle}/${group}`, 'nest_group')).toBe(0)
  })
})
