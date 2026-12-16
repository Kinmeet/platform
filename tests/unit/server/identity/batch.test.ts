import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { createGroup, setMember } from '../../../../server/identity/groups'
import { issueEnrolmentLink } from '../../../../server/identity/passkeys/enrolment'
import {
  closePerson,
  getPerson,
  invitePerson,
  suspendPerson,
} from '../../../../server/identity/people'
import {
  activeGrants,
  endAllRolesStatement,
  endRole,
  grantRoleToPerson,
} from '../../../../server/identity/roles'
import { identityStoreFromEnv, type IdentityStore } from '../../../../server/identity/store'
import { auditEntry, auditLog } from '../../../../server/utils/admin/people'

// A change and its audit entry commit in one batch, or not at all (#230, the Security
// Reviewer). Each test passes an audit entry the table refuses, and checks the change didn't
// happen either. Made-up people, addresses and keys only.
const KEYS = {
  DATA_KEY: `v1.${btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))}`,
  BLIND_INDEX_KEY: 'made-up blind index key for tests, 32 chars or more',
}
const ACTOR = { id: 'mail:test-secretary' }

let store: IdentityStore

beforeEach(async () => {
  store = (await identityStoreFromEnv({ DB: env.DB, ...KEYS }))!
  await env.DB.batch([
    env.DB.prepare('DELETE FROM enrolment_links'),
    env.DB.prepare('DELETE FROM role_assignments'),
    env.DB.prepare('DELETE FROM group_members'),
    env.DB.prepare('DELETE FROM groups'),
    env.DB.prepare('DELETE FROM people'),
  ])
})

/** An audit entry the table's CHECK refuses: a list view that names a row. */
function refused() {
  return store.db.insert(auditLog).values({
    id: crypto.randomUUID(),
    at: 1_800_000_000,
    actor: ACTOR.id,
    action: 'view_people',
    targetTable: 'people',
    targetId: 'not-allowed-here',
    deleteAfter: 1_900_000_000,
  })
}

const someone = () =>
  invitePerson(
    store,
    {
      kind: 'managed',
      callName: 'Test Volunteer',
      mailbox: 'test.volunteer',
      domain: 'example.org',
    },
    ACTOR.id,
  )

describe('a change and its audit entry', () => {
  it('commit together when the entry is allowed', async () => {
    const id = await someone()
    const assignment = await grantRoleToPerson(
      store,
      id,
      { role: 'central_team' },
      ACTOR.id,
      undefined,
      (assignmentId) => [auditEntry(store, ACTOR, 'grant_role', assignmentId)],
    )
    const row = await env.DB.prepare(
      `SELECT count(*) AS n FROM audit_log WHERE action = 'grant_role' AND target_id = ?`,
    )
      .bind(assignment)
      .first<{ n: number }>()
    expect(row?.n).toBe(1)
  })

  it('leave no person when the entry is refused', async () => {
    await expect(
      invitePerson(
        store,
        { kind: 'own_email', callName: 'Test Helper', address: 'test.helper@example.com' },
        ACTOR.id,
        undefined,
        () => [refused()],
      ),
    ).rejects.toThrow()
    expect(await env.DB.prepare('SELECT count(*) AS n FROM people').first()).toEqual({ n: 0 })
  })

  it('leave no grant when the entry is refused', async () => {
    const id = await someone()
    await expect(
      grantRoleToPerson(store, id, { role: 'central_team' }, ACTOR.id, undefined, () => [
        refused(),
      ]),
    ).rejects.toThrow()
    expect(await activeGrants(store, id)).toEqual([])
  })

  it('leave a role in place when ending it is refused', async () => {
    const id = await someone()
    const assignment = await grantRoleToPerson(store, id, { role: 'central_team' }, ACTOR.id)
    await expect(endRole(store, assignment, ACTOR.id, undefined, {}, [refused()])).rejects.toThrow()
    expect(await activeGrants(store, id)).toEqual([{ role: 'central_team', groupId: null }])
  })

  it('leave someone unsuspended, or open with their roles, when the entry is refused', async () => {
    const id = await someone()
    await grantRoleToPerson(store, id, { role: 'central_team' }, ACTOR.id)
    await expect(suspendPerson(store, id, undefined, [refused()])).rejects.toThrow()
    expect((await getPerson(store, id))?.status).toBe('invited')

    const roles = await endAllRolesStatement(store, id, ACTOR.id)
    await expect(closePerson(store, id, undefined, [roles.statement, refused()])).rejects.toThrow()
    expect((await getPerson(store, id))?.status).toBe('invited')
    expect(await activeGrants(store, id)).toEqual([{ role: 'central_team', groupId: null }])
  })

  it('leave no link and no membership when the entry is refused', async () => {
    const id = await someone()
    await expect(
      issueEnrolmentLink(
        store,
        { personId: id, kind: 'first', issuedBy: ACTOR.id, now: 1_800_000_000 },
        [refused()],
      ),
    ).rejects.toThrow()
    expect(await env.DB.prepare('SELECT count(*) AS n FROM enrolment_links').first()).toEqual({
      n: 0,
    })
    const group = await createGroup(
      store,
      { kind: 'local_group', slug: 'sample', name: 'Sample Group' },
      ACTOR.id,
    )
    await expect(
      setMember(store, group, id, 'member', ACTOR.id, { roleGrant: false }, undefined, [refused()]),
    ).rejects.toThrow()
    expect(await env.DB.prepare('SELECT count(*) AS n FROM group_members').first()).toEqual({
      n: 0,
    })
  })
})
