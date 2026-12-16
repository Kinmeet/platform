import type { H3Event } from 'h3'
import { describe, expect, it } from 'vitest'
import {
  requireGroupPermission,
  requirePermission,
  type Actor,
} from '../../../../../server/utils/auth/actor'
import { accessFor } from '../../../../../shared/auth/permissions'
import type { P4Role } from '../../../../../shared/privacy/roles'

// "May X in group G" (#231). Made-up ids only.
const LEEDS = 'group-sample-leeds'
const YORK = 'group-sample-york'
const NOW = Math.floor(Date.now() / 1000)

function eventFor(grants: { role: P4Role; groupId: string | null }[], reassertedAt: number | null) {
  const access = accessFor(grants)
  const actor: Actor = {
    id: 'person:test-helper',
    personId: 'test-helper',
    grants,
    address: 'helper@example.com',
    name: 'Test Helper',
    roles: [],
    permissions: access.permissions,
    inGroup: access.inGroup,
    reassertedAt,
  }
  return { context: { actor } } as unknown as H3Event
}

function failure(run: () => unknown): unknown {
  try {
    run()
  } catch (error) {
    return (error as { statusCode: number; data: unknown }).data
  }
  return 'allowed'
}

describe('requireGroupPermission', () => {
  const helper = eventFor([{ role: 'helper', groupId: LEEDS }], null)

  it('lets a helper act in their own group', () => {
    expect(requireGroupPermission(helper, 'incidents.report', LEEDS).id).toBe('person:test-helper')
  })

  it('refuses the same helper in another group, or for a permission they lack', () => {
    expect(failure(() => requireGroupPermission(helper, 'incidents.report', YORK))).toEqual({
      ok: false,
      error: 'forbidden',
    })
    expect(failure(() => requireGroupPermission(helper, 'submissions.read', LEEDS))).toEqual({
      ok: false,
      error: 'forbidden',
    })
  })

  it('never treats a group permission as network-wide', () => {
    expect(failure(() => requirePermission(helper, 'meets.read_upcoming'))).toEqual({
      ok: false,
      error: 'forbidden',
    })
  })

  it('lets a network role act in any group, with the fresh passkey rule', () => {
    const secretary = eventFor([{ role: 'secretary', groupId: null }], null)
    expect(requireGroupPermission(secretary, 'submissions.read', YORK).id).toBeTruthy()
    expect(failure(() => requireGroupPermission(secretary, 'submissions.export', YORK))).toEqual({
      ok: false,
      error: 'step_up_required',
      confirm: '/api/auth/sign-in?confirm=1',
    })
    const fresh = eventFor([{ role: 'secretary', groupId: null }], NOW)
    expect(requireGroupPermission(fresh, 'submissions.export', YORK).id).toBeTruthy()
  })

  it('needs a signed-in actor', () => {
    const none = { context: {} } as unknown as H3Event
    expect(failure(() => requireGroupPermission(none, 'incidents.report', LEEDS))).toEqual({
      ok: false,
      error: 'signed_out',
    })
  })
})
