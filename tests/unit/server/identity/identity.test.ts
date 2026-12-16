import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { dataKeyringFrom } from '../../../../server/crypto/envelope'
import {
  createGroup,
  effectiveGroupIds,
  managesGroup,
  nestGroup,
  removeMember,
  unnestGroup,
  setMember,
} from '../../../../server/identity/groups'
import {
  canSignIn,
  cleanMailbox,
  closePerson,
  findPersonByAddress,
  findPersonByOidcSub,
  getPerson,
  invitePerson,
  readPerson,
  recordSignIn,
  suspendPerson,
  unsuspendPerson,
} from '../../../../server/identity/people'
import {
  activeDeleteAfter,
  closedDeleteAfter,
  invitedDeleteAfter,
} from '../../../../server/identity/retention'
import {
  activeGrants,
  endAllRoles,
  endRole,
  grantRoleToPerson,
  grantRoleToTeam,
  managedOnly,
  unscopedRoles,
} from '../../../../server/identity/roles'
import { groupScopedRoles } from '../../../../server/identity/rules'
import { actorFromSession, personActor } from '../../../../server/utils/auth/actor'
import { mayInGroup } from '../../../../shared/auth/permissions'
import { p4Roles } from '../../../../shared/privacy/roles'
import {
  IdentityError,
  identityDb,
  identityStoreFromEnv,
  type IdentityStore,
} from '../../../../server/identity/store'
import { deleteExpiredRows } from '../../../../server/utils/db/deletion'

// ADR-0016, #230. Made-up people, addresses and keys only.
const NOW = 1_800_000_000
const DAY = 24 * 60 * 60
const ACTOR = 'mail:test-secretary'
const DOMAIN = 'example.org'
const BLIND_KEY = 'test-blind-index-key-0123456789abcdef'

function makeKey(version = 1): string {
  const raw = crypto.getRandomValues(new Uint8Array(32))
  return `v${version}.${btoa(String.fromCharCode(...raw))}`
}

let store: IdentityStore
// A caller who has checked `roles.grant` with a fresh passkey, and a group manager who hasn't.
const GRANT = { roleGrant: true }
const MANAGER = { roleGrant: false }
// A second person (the other of the lead and deputy) who confirmed with a fresh passkey.
const CONFIRMER = 'mail:test-deputy'
const TWO = { roleGrant: true, confirmedBy: CONFIRMER }

beforeEach(async () => {
  const ring = await dataKeyringFrom(makeKey(), undefined)
  if (!ring) throw new Error('test key refused')
  store = { db: identityDb(env.DB), ring, blindIndexKey: BLIND_KEY }
  // Each test starts from empty identity tables.
  await env.DB.batch([
    env.DB.prepare('DELETE FROM role_assignments'),
    env.DB.prepare('DELETE FROM group_members'),
    env.DB.prepare('DELETE FROM group_subgroups'),
    env.DB.prepare('DELETE FROM groups'),
    env.DB.prepare('DELETE FROM people'),
  ])
})

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    if (error instanceof IdentityError) return error.code
    throw error
  }
  return 'no_error'
}

function managed(mailbox: string, callName = 'Test Organiser', oidcSub?: string) {
  return invitePerson(
    store,
    { kind: 'managed', callName, mailbox, domain: DOMAIN, oidcSub },
    ACTOR,
    NOW,
  )
}

function ownEmail(address: string, callName = 'Test Helper') {
  return invitePerson(store, { kind: 'own_email', callName, address }, ACTOR, NOW)
}

describe('the store', () => {
  it('refuses to start without the data key or the blind index key', async () => {
    expect(await identityStoreFromEnv({ DB: env.DB })).toBeNull()
    expect(
      await identityStoreFromEnv({ DB: env.DB, DATA_KEY: makeKey(), BLIND_INDEX_KEY: 'short' }),
    ).toBeNull()
    expect(
      await identityStoreFromEnv({ DB: env.DB, DATA_KEY: makeKey(), BLIND_INDEX_KEY: BLIND_KEY }),
    ).not.toBeNull()
  })
})

describe('people', () => {
  it('stores the community name and address sealed, and finds them by the blind index', async () => {
    const id = await managed('sample.organiser', 'Sample Organiser')
    const raw = await env.DB.prepare('SELECT * FROM people WHERE id = ?')
      .bind(id)
      .first<Record<string, unknown>>()
    expect(raw).not.toBeNull()
    const stored = JSON.stringify(raw)
    expect(stored).not.toContain('Sample Organiser')
    expect(stored).not.toContain('sample.organiser@')
    expect(raw!.call_name_sealed).toMatch(/^e1\.v1\./)
    expect(raw!.mailbox_local).toBe('sample.organiser')
    expect(raw!.status).toBe('invited')
    expect(raw!.delete_after).toBe(invitedDeleteAfter(NOW))

    const found = await findPersonByAddress(store, '  Sample.Organiser@EXAMPLE.org ')
    expect(found?.id).toBe(id)
    expect(await readPerson(store, found!)).toMatchObject({
      callName: 'Sample Organiser',
      loginEmail: `sample.organiser@${DOMAIN}`,
      kind: 'managed',
      mailbox: 'sample.organiser',
    })
  })

  it('refuses a taken address, a taken mailbox (dots ignored) and reserved mailboxes', async () => {
    await managed('sampleorganiser')
    expect(await code(managed('sample.organiser'))).toBe('mailbox_taken')
    await ownEmail('helper@example.com')
    expect(await code(ownEmail('HELPER@example.com'))).toBe('address_taken')
    for (const name of ['safeguarding', 'chair', 'no-reply', 'safe.guarding']) {
      expect(() => cleanMailbox(name)).toThrow(IdentityError)
    }
    expect(await code(managed('Not Valid'))).toBe('mailbox_invalid')
  })

  it('refuses names and addresses it cannot store safely', async () => {
    expect(await code(ownEmail('not-an-address'))).toBe('address_invalid')
    expect(await code(ownEmail('helper@example.com', ''))).toBe('call_name_invalid')
    expect(await code(ownEmail('helper@example.com', 'x'.repeat(61)))).toBe('call_name_invalid')
    expect(await code(ownEmail('helper@example.com', 'Bad\u0007Name'))).toBe('call_name_invalid')
  })

  it('links a managed account to its Kinmeet mail account', async () => {
    const id = await invitePerson(
      store,
      {
        kind: 'managed',
        callName: 'Test Trustee',
        mailbox: 'trustee-test',
        domain: DOMAIN,
        oidcSub: 'mail-sub-1',
      },
      ACTOR,
      NOW,
    )
    expect((await findPersonByOidcSub(store, 'mail-sub-1'))?.id).toBe(id)
    expect(await findPersonByOidcSub(store, 'mail-sub-2')).toBeNull()
  })

  it('activates on first sign-in and moves the deletion date on with each one', async () => {
    const id = await ownEmail('helper@example.com')
    await recordSignIn(store, id, NOW + DAY)
    let row = await getPerson(store, id)
    expect(row).toMatchObject({
      status: 'active',
      lastSignInAt: NOW + DAY,
      deleteAfter: activeDeleteAfter(NOW + DAY),
    })
    await recordSignIn(store, id, NOW + 100 * DAY)
    row = await getPerson(store, id)
    expect(row?.deleteAfter).toBe(activeDeleteAfter(NOW + 100 * DAY))
  })

  it('stops a suspended or closed person signing in, and closing sets the 30-day date', async () => {
    const id = await ownEmail('helper@example.com')
    await recordSignIn(store, id, NOW)
    const before = (await getPerson(store, id))!.deleteAfter
    await suspendPerson(store, id, NOW + DAY)
    // A suspension doesn't move the deletion date (ADR-0016 retention).
    expect((await getPerson(store, id))!.deleteAfter).toBe(before)
    expect(canSignIn((await getPerson(store, id))!)).toBe(false)
    expect(await code(recordSignIn(store, id, NOW))).toBe('person_not_found')
    await unsuspendPerson(store, id)
    expect(canSignIn((await getPerson(store, id))!)).toBe(true)
    await closePerson(store, id, NOW + DAY)
    const row = await getPerson(store, id)
    expect(row).toMatchObject({
      status: 'closed',
      closedAt: NOW + DAY,
      deleteAfter: closedDeleteAfter(NOW + DAY),
    })
    expect(canSignIn(row!)).toBe(false)
    expect(await code(closePerson(store, id))).toBe('person_not_found')
  })

  it('keeps the database rules even if the code were bypassed', async () => {
    const id = await ownEmail('helper@example.com')
    // An own-email account can't have a mailbox; a closed account needs its date.
    await expect(
      env.DB.prepare("UPDATE people SET mailbox_local = 'x' WHERE id = ?").bind(id).run(),
    ).rejects.toThrow()
    await expect(
      env.DB.prepare("UPDATE people SET status = 'closed' WHERE id = ?").bind(id).run(),
    ).rejects.toThrow()
    await expect(
      env.DB.prepare("UPDATE people SET call_name_sealed = 'Plain Name' WHERE id = ?")
        .bind(id)
        .run(),
    ).rejects.toThrow()
  })
})

describe('groups', () => {
  it('nests groups, counts members of a subgroup as in the parent, and refuses loops', async () => {
    const all = await createGroup(
      store,
      { kind: 'team', slug: 'group-volunteers', name: 'All group volunteers' },
      ACTOR,
      NOW,
    )
    const leeds = await createGroup(
      store,
      { kind: 'local_group', slug: 'leeds', name: 'Sample Leeds' },
      ACTOR,
      NOW,
    )
    await nestGroup(store, all, leeds, ACTOR, GRANT, NOW)
    expect(await code(nestGroup(store, leeds, all, ACTOR, GRANT, NOW))).toBe('group_loop')
    expect(await code(nestGroup(store, leeds, leeds, ACTOR, GRANT, NOW))).toBe('group_loop')

    const person = await managed('sample.organiser')
    await setMember(store, leeds, person, 'member', ACTOR, GRANT, NOW)
    expect((await effectiveGroupIds(store, person)).sort()).toEqual([all, leeds].sort())
    expect(await managesGroup(store, person, leeds)).toBe(false)
    await setMember(store, leeds, person, 'manager', ACTOR, GRANT, NOW)
    expect(await managesGroup(store, person, leeds)).toBe(true)
    expect(await managesGroup(store, person, all)).toBe(false)
    expect(await removeMember(store, leeds, person, ACTOR, MANAGER, NOW)).toBe(true)
    expect(await effectiveGroupIds(store, person)).toEqual([])
  })

  it('refuses a taken or badly formed slug', async () => {
    await createGroup(
      store,
      { kind: 'local_group', slug: 'leeds', name: 'Sample Leeds' },
      ACTOR,
      NOW,
    )
    expect(
      await code(createGroup(store, { kind: 'team', slug: 'LEEDS', name: 'Other' }, ACTOR, NOW)),
    ).toBe('group_slug_taken')
    expect(
      await code(
        createGroup(store, { kind: 'team', slug: 'no spaces', name: 'Other' }, ACTOR, NOW),
      ),
    ).toBe('group_slug_invalid')
  })
})

describe('roles', () => {
  it('gives a person their own roles and their teams’ roles, network-wide or in one group', async () => {
    const board = await createGroup(
      store,
      { kind: 'team', slug: 'board', name: 'Board' },
      ACTOR,
      NOW,
    )
    const leeds = await createGroup(
      store,
      { kind: 'local_group', slug: 'leeds', name: 'Sample Leeds' },
      ACTOR,
      NOW,
    )
    const person = await managed('sample.trustee', 'Sample Trustee')
    await grantRoleToTeam(store, board, { role: 'trustee' }, ACTOR, NOW)
    await grantRoleToPerson(store, person, { role: 'organiser', scopeGroupId: leeds }, ACTOR, NOW)

    expect(await activeGrants(store, person, NOW)).toEqual([{ role: 'organiser', groupId: leeds }])
    await setMember(store, board, person, 'member', ACTOR, GRANT, NOW)
    const grants = await activeGrants(store, person, NOW)
    expect(grants).toEqual([
      { role: 'organiser', groupId: leeds },
      { role: 'trustee', groupId: null },
    ])
    expect(unscopedRoles(grants)).toEqual(['trustee'])

    // Leaving the team takes its roles away at once.
    await removeMember(store, board, person, ACTOR, GRANT, NOW)
    expect(await activeGrants(store, person, NOW + 1)).toEqual([
      { role: 'organiser', groupId: leeds },
    ])
  })

  it('ends roles at once, and a role with an end date stops on that date', async () => {
    const person = await managed('sample.secretary')
    const id = await grantRoleToPerson(store, person, { role: 'secretary' }, ACTOR, NOW)
    await grantRoleToPerson(store, person, { role: 'treasurer', endsAt: NOW + DAY }, ACTOR, NOW)
    expect((await activeGrants(store, person, NOW)).map((grant) => grant.role)).toEqual([
      'secretary',
      'treasurer',
    ])
    expect((await activeGrants(store, person, NOW + DAY)).map((grant) => grant.role)).toEqual([
      'secretary',
    ])
    await endRole(store, id, ACTOR, NOW + 2 * DAY)
    expect(await activeGrants(store, person, NOW + 2 * DAY)).toEqual([])
    expect(await code(endRole(store, id, ACTOR, NOW + 3 * DAY))).toBe('assignment_not_found')
  })

  it('gives a suspended or closed person nothing, and ends every role when they leave', async () => {
    const person = await managed('sample.secretary')
    await grantRoleToPerson(store, person, { role: 'secretary' }, ACTOR, NOW)
    await suspendPerson(store, person, NOW)
    expect(await activeGrants(store, person, NOW)).toEqual([])
    await unsuspendPerson(store, person)
    expect(await endAllRoles(store, person, ACTOR, NOW + 1)).toBe(1)
    await closePerson(store, person, NOW + 1)
    expect(await activeGrants(store, person, NOW + 1)).toEqual([])
    expect(
      await code(grantRoleToPerson(store, person, { role: 'secretary' }, ACTOR, NOW + 2)),
    ).toBe('person_closed')
  })

  it('never gives an own-email account a managed role, directly or through a team', async () => {
    const team = await createGroup(
      store,
      { kind: 'team', slug: 'central-team', name: 'Central team' },
      ACTOR,
      NOW,
    )
    const helper = await ownEmail('helper@example.com')
    // Joined before the team carried a role, then the team is given one: still nothing.
    await setMember(store, team, helper, 'member', ACTOR, MANAGER, NOW)
    await grantRoleToTeam(store, team, { role: 'central_team' }, ACTOR, NOW)
    expect(await activeGrants(store, helper, NOW)).toEqual([])
    expect(await code(grantRoleToPerson(store, helper, { role: 'central_team' }, ACTOR, NOW))).toBe(
      'role_not_for_own_email',
    )
    // Joining a team that carries a managed role is refused outright.
    const other = await ownEmail('other-helper@example.com')
    expect(await code(setMember(store, team, other, 'member', ACTOR, GRANT, NOW))).toBe(
      'role_not_for_own_email',
    )
  })

  // plan 5.4, #231: an own-email account holds `helper` and nothing else.
  it.each(p4Roles)(
    'grants %s to an own-email account only if it is the helper role',
    async (role) => {
      const leeds = await createGroup(
        store,
        { kind: 'local_group', slug: 'leeds', name: 'Sample Leeds' },
        ACTOR,
        NOW,
      )
      const helper = await ownEmail('helper@example.com')
      const staff = await managed('sample.volunteer', 'Sample Volunteer')
      const input = {
        role,
        scopeGroupId: groupScopedRoles.has(role) ? leeds : null,
        confirmedBy: CONFIRMER,
      }
      expect(await code(grantRoleToPerson(store, helper, input, ACTOR, NOW))).toBe(
        managedOnly(role) ? 'role_not_for_own_email' : 'no_error',
      )
      expect((await activeGrants(store, helper, NOW)).map((grant) => grant.role)).toEqual(
        managedOnly(role) ? [] : [role],
      )
      // A managed account may hold every role.
      expect(await code(grantRoleToPerson(store, staff, input, ACTOR, NOW))).toBe('no_error')
    },
  )

  it('always gives a helper one local group, directly or through a team', async () => {
    const leeds = await createGroup(
      store,
      { kind: 'local_group', slug: 'leeds', name: 'Sample Leeds' },
      ACTOR,
      NOW,
    )
    const helpers = await createGroup(
      store,
      { kind: 'team', slug: 'leeds-helpers', name: 'Sample Leeds helpers' },
      ACTOR,
      NOW,
    )
    const helper = await ownEmail('helper@example.com')
    expect(await code(grantRoleToPerson(store, helper, { role: 'helper' }, ACTOR, NOW))).toBe(
      'role_needs_scope',
    )
    expect(await code(grantRoleToTeam(store, helpers, { role: 'helper' }, ACTOR, NOW))).toBe(
      'role_needs_scope',
    )
    // A team that carries only the helper role takes own-email members, as a role grant.
    await grantRoleToTeam(store, helpers, { role: 'helper', scopeGroupId: leeds }, ACTOR, NOW)
    expect(await code(setMember(store, helpers, helper, 'member', ACTOR, MANAGER, NOW))).toBe(
      'membership_is_role_grant',
    )
    await setMember(store, helpers, helper, 'member', ACTOR, GRANT, NOW)
    expect(await activeGrants(store, helper, NOW)).toEqual([{ role: 'helper', groupId: leeds }])
  })

  it('builds a platform actor whose group roles act in their own group only', async () => {
    const leeds = await createGroup(
      store,
      { kind: 'local_group', slug: 'leeds', name: 'Sample Leeds' },
      ACTOR,
      NOW,
    )
    const york = await createGroup(
      store,
      { kind: 'local_group', slug: 'york', name: 'Sample York' },
      ACTOR,
      NOW,
    )
    const helper = await ownEmail('helper@example.com')
    await grantRoleToPerson(store, helper, { role: 'helper', scopeGroupId: leeds }, ACTOR, NOW)
    const session = {
      idHash: 'test-session-hash',
      subject: `person:${helper}`,
      personId: helper,
      address: '',
      name: '',
      roles: [],
      amr: ['email'],
      authTime: NOW,
      reassertedAt: null,
    }
    const actor = await personActor(store, session, NOW)
    if (!actor) throw new Error('expected an actor')
    expect(actor.grants).toEqual([{ role: 'helper', groupId: leeds }])
    expect(actor.roles).toEqual([])
    expect([...actor.permissions]).toEqual(['training.read_own'])
    expect(mayInGroup(actor, 'meets.read_upcoming', leeds)).toBe(true)
    expect(mayInGroup(actor, 'meets.read_upcoming', york)).toBe(false)
    expect(mayInGroup(actor, 'submissions.read', leeds)).toBe(false)

    // Kinmeet mail can't say which group a role is for, so its group roles give nothing.
    const mail = actorFromSession({
      ...session,
      subject: 'mail:test-organiser',
      personId: null,
      roles: ['organiser', 'helper', 'central_team'],
    })
    // The central team's own permissions, people admin included (#230).
    expect([...mail.permissions].sort()).toEqual(
      // The central team's own permissions, the directory included (#234).
      [
        'directory.read',
        'groups.manage',
        'people.read',
        'safeguarding.hand_over',
        'submissions.move',
        'submissions.read',
      ].sort(),
    )
    expect(mail.inGroup.size).toBe(0)
    expect(mayInGroup(mail, 'meets.read_upcoming', leeds)).toBe(false)
  })

  it('treats joining a team that carries roles as a role grant, which a manager cannot make', async () => {
    const board = await createGroup(
      store,
      { kind: 'team', slug: 'board', name: 'Board' },
      ACTOR,
      NOW,
    )
    const officers = await createGroup(
      store,
      { kind: 'team', slug: 'officers', name: 'Officers' },
      ACTOR,
      NOW,
    )
    const plain = await createGroup(
      store,
      { kind: 'team', slug: 'picnic-helpers', name: 'Picnic helpers' },
      ACTOR,
      NOW,
    )
    await grantRoleToTeam(store, board, { role: 'trustee' }, ACTOR, NOW)
    const person = await managed('sample.person')

    // A manager can add people to a team with no roles…
    await setMember(store, plain, person, 'member', ACTOR, MANAGER, NOW)
    // …but not to one that carries roles, directly or through nesting.
    expect(await code(setMember(store, board, person, 'member', ACTOR, MANAGER, NOW))).toBe(
      'membership_is_role_grant',
    )
    expect(await code(nestGroup(store, board, officers, ACTOR, MANAGER, NOW))).toBe(
      'membership_is_role_grant',
    )
    await nestGroup(store, board, officers, ACTOR, GRANT, NOW)
    expect(await code(setMember(store, officers, person, 'member', ACTOR, MANAGER, NOW))).toBe(
      'membership_is_role_grant',
    )
    await setMember(store, officers, person, 'member', ACTOR, GRANT, NOW)
    expect((await activeGrants(store, person, NOW)).map((grant) => grant.role)).toEqual(['trustee'])
  })

  it('checks scopes, unknown roles, team kinds and who may hold the safeguarding lead role', async () => {
    const leeds = await createGroup(
      store,
      { kind: 'local_group', slug: 'leeds', name: 'Sample Leeds' },
      ACTOR,
      NOW,
    )
    const board = await createGroup(
      store,
      { kind: 'team', slug: 'board', name: 'Board' },
      ACTOR,
      NOW,
    )
    const safeguarding = await createGroup(
      store,
      { kind: 'team', slug: 'safeguarding', name: 'Safeguarding' },
      ACTOR,
      NOW,
    )
    const person = await managed('sample.organiser')

    expect(await code(grantRoleToPerson(store, person, { role: 'organiser' }, ACTOR, NOW))).toBe(
      'role_needs_scope',
    )
    expect(
      await code(
        grantRoleToPerson(store, person, { role: 'organiser', scopeGroupId: board }, ACTOR, NOW),
      ),
    ).toBe('not_a_local_group')
    expect(
      await code(
        grantRoleToPerson(store, person, { role: 'trustee', scopeGroupId: leeds }, ACTOR, NOW),
      ),
    ).toBe('role_scope_not_allowed')
    expect(await code(grantRoleToPerson(store, person, { role: 'owner' }, ACTOR, NOW))).toBe(
      'role_unknown',
    )
    expect(await code(grantRoleToTeam(store, leeds, { role: 'trustee' }, ACTOR, NOW))).toBe(
      'not_a_team',
    )
    expect(
      await code(grantRoleToTeam(store, board, { role: 'safeguarding_lead' }, ACTOR, NOW)),
    ).toBe('role_team_not_allowed')
    expect(
      await code(
        grantRoleToTeam(
          store,
          safeguarding,
          { role: 'safeguarding_lead', confirmedBy: CONFIRMER },
          ACTOR,
          NOW,
        ),
      ),
    ).toBe('no_error')
  })

  it('needs two people to grant or end the safeguarding lead role, however it moves', async () => {
    const safeguarding = await createGroup(
      store,
      { kind: 'team', slug: 'safeguarding', name: 'Safeguarding' },
      ACTOR,
      NOW,
    )
    const lead = await managed('sample.lead')
    const deputy = await managed('sample.deputy')

    // Directly: refused alone, and refused when the same person "confirms".
    expect(
      await code(grantRoleToPerson(store, lead, { role: 'safeguarding_lead' }, ACTOR, NOW)),
    ).toBe('two_people_required')
    expect(
      await code(
        grantRoleToPerson(
          store,
          lead,
          { role: 'safeguarding_lead', confirmedBy: ACTOR },
          ACTOR,
          NOW,
        ),
      ),
    ).toBe('two_people_required')
    const direct = await grantRoleToPerson(
      store,
      lead,
      { role: 'safeguarding_lead', confirmedBy: CONFIRMER },
      ACTOR,
      NOW,
    )
    expect(await code(endRole(store, direct, ACTOR, NOW + 1))).toBe('two_people_required')
    await endRole(store, direct, ACTOR, NOW + 1, { confirmedBy: CONFIRMER })
    expect(await activeGrants(store, lead, NOW + 2)).toEqual([])

    // Through the team: grant, join and leave all need the second person.
    expect(
      await code(grantRoleToTeam(store, safeguarding, { role: 'safeguarding_lead' }, ACTOR, NOW)),
    ).toBe('two_people_required')
    await grantRoleToTeam(
      store,
      safeguarding,
      { role: 'safeguarding_lead', confirmedBy: CONFIRMER },
      ACTOR,
      NOW,
    )
    expect(await code(setMember(store, safeguarding, deputy, 'member', ACTOR, GRANT, NOW))).toBe(
      'two_people_required',
    )
    await setMember(store, safeguarding, deputy, 'member', ACTOR, TWO, NOW)
    expect((await activeGrants(store, deputy, NOW)).map((grant) => grant.role)).toEqual([
      'safeguarding_lead',
    ])
    expect(await code(removeMember(store, safeguarding, deputy, ACTOR, GRANT, NOW))).toBe(
      'two_people_required',
    )
    expect(await removeMember(store, safeguarding, deputy, ACTOR, TWO, NOW)).toBe(true)

    // Leaving: ending everything someone holds directly needs two people too.
    await grantRoleToPerson(
      store,
      lead,
      { role: 'safeguarding_lead', confirmedBy: CONFIRMER },
      ACTOR,
      NOW + 3,
    )
    expect(await code(endAllRoles(store, lead, ACTOR, NOW + 4))).toBe('two_people_required')
    expect(await endAllRoles(store, lead, ACTOR, NOW + 4, { confirmedBy: CONFIRMER })).toBe(1)
  })

  it('never lets someone act on their own safeguarding lead role', async () => {
    const lead = await managed('sample.lead', 'Sample Lead', 'test-lead-sub')
    const asLead = 'mail:test-lead-sub'
    // Granting it to yourself, or confirming your own grant.
    expect(
      await code(
        grantRoleToPerson(
          store,
          lead,
          { role: 'safeguarding_lead', confirmedBy: CONFIRMER },
          asLead,
          NOW,
        ),
      ),
    ).toBe('own_role_change')
    expect(
      await code(
        grantRoleToPerson(
          store,
          lead,
          { role: 'safeguarding_lead', confirmedBy: asLead },
          ACTOR,
          NOW,
        ),
      ),
    ).toBe('own_role_change')
    const id = await grantRoleToPerson(
      store,
      lead,
      { role: 'safeguarding_lead', confirmedBy: CONFIRMER },
      ACTOR,
      NOW,
    )
    // Ending it, or everything, as the person themselves.
    expect(
      await code(endRole(store, id, `person:${lead}`, NOW + 1, { confirmedBy: CONFIRMER })),
    ).toBe('own_role_change')
    expect(
      await code(endAllRoles(store, lead, ACTOR, NOW + 1, { confirmedBy: `person:${lead}` })),
    ).toBe('own_role_change')
    // Ordinary roles are not affected.
    const trustee = await grantRoleToPerson(store, lead, { role: 'trustee' }, asLead, NOW)
    await endRole(store, trustee, asLead, NOW + 1)
  })

  it('never passes the safeguarding lead role to a group nested inside the safeguarding team', async () => {
    const safeguarding = await createGroup(
      store,
      { kind: 'team', slug: 'safeguarding', name: 'Safeguarding' },
      ACTOR,
      NOW,
    )
    const helpers = await createGroup(
      store,
      { kind: 'team', slug: 'helpers', name: 'Helpers' },
      ACTOR,
      NOW,
    )
    const person = await managed('sample.helper')
    await setMember(store, helpers, person, 'member', ACTOR, GRANT, NOW)

    // A team with a subgroup can't be given the role.
    await nestGroup(store, safeguarding, helpers, ACTOR, GRANT, NOW)
    expect(
      await code(
        grantRoleToTeam(
          store,
          safeguarding,
          { role: 'safeguarding_lead', confirmedBy: CONFIRMER },
          ACTOR,
          NOW,
        ),
      ),
    ).toBe('safeguarding_team_not_nestable')
    await unnestGroup(store, safeguarding, helpers, ACTOR, GRANT, NOW)

    // Once it holds the role, nothing may be nested inside it, even with two people.
    await grantRoleToTeam(
      store,
      safeguarding,
      { role: 'safeguarding_lead', confirmedBy: CONFIRMER },
      ACTOR,
      NOW,
    )
    expect(await code(nestGroup(store, safeguarding, helpers, ACTOR, TWO, NOW))).toBe(
      'safeguarding_team_not_nestable',
    )

    // And if a nesting got into the database some other way, the role still doesn't flow down.
    await env.DB.prepare(
      'INSERT INTO group_subgroups (parent_id, child_id, added_at, added_by) VALUES (?, ?, ?, ?)',
    )
      .bind(safeguarding, helpers, NOW, ACTOR)
      .run()
    expect(await activeGrants(store, person, NOW)).toEqual([])
  })

  it('treats leaving or unnesting from a team that carries roles as a role change', async () => {
    const board = await createGroup(
      store,
      { kind: 'team', slug: 'board', name: 'Board' },
      ACTOR,
      NOW,
    )
    const officers = await createGroup(
      store,
      { kind: 'team', slug: 'officers', name: 'Officers' },
      ACTOR,
      NOW,
    )
    const person = await managed('sample.officer')
    await grantRoleToTeam(store, board, { role: 'trustee' }, ACTOR, NOW)
    await setMember(store, board, person, 'member', ACTOR, GRANT, NOW)
    await nestGroup(store, board, officers, ACTOR, GRANT, NOW)

    // A group manager can't remove someone from it, or take a subgroup out.
    expect(await code(removeMember(store, board, person, ACTOR, MANAGER, NOW))).toBe(
      'membership_is_role_grant',
    )
    expect(await code(unnestGroup(store, board, officers, ACTOR, MANAGER, NOW))).toBe(
      'membership_is_role_grant',
    )
    await unnestGroup(store, board, officers, ACTOR, GRANT, NOW)
    expect(await removeMember(store, board, person, ACTOR, GRANT, NOW)).toBe(true)
  })
})

describe('retention (P3 accounts, D-47)', () => {
  it('deletes unaccepted invitations, idle and closed accounts with their roles and memberships', async () => {
    const team = await createGroup(
      store,
      { kind: 'team', slug: 'board', name: 'Board' },
      ACTOR,
      NOW,
    )
    const invited = await ownEmail('invited@example.com')
    const closed = await managed('sample.closed')
    const active = await managed('sample.active')
    await setMember(store, team, closed, 'member', ACTOR, GRANT, NOW)
    await grantRoleToPerson(store, closed, { role: 'trustee' }, ACTOR, NOW)
    await recordSignIn(store, active, NOW)
    await closePerson(store, closed, NOW)

    // Day 29: nothing is due yet.
    expect((await deleteExpiredRows(env.DB, NOW + 29 * DAY)).people).toBe(0)
    // Day 30: the invitation and the closed account go; the active one stays.
    expect((await deleteExpiredRows(env.DB, NOW + 30 * DAY)).people).toBe(2)
    expect(await getPerson(store, invited)).toBeNull()
    expect(await getPerson(store, closed)).toBeNull()
    expect(await getPerson(store, active)).not.toBeNull()
    const left = await env.DB.prepare(
      'SELECT (SELECT count(*) FROM group_members) AS members, (SELECT count(*) FROM role_assignments) AS roles',
    ).first<{ members: number; roles: number }>()
    expect(left).toEqual({ members: 0, roles: 0 })
    // An account nobody signs in to for 12 months goes 30 days after that.
    expect((await deleteExpiredRows(env.DB, activeDeleteAfter(NOW) - 1)).people).toBe(0)
    expect((await deleteExpiredRows(env.DB, activeDeleteAfter(NOW))).people).toBe(1)
  })
})
