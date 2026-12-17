import type { H3Event } from 'h3'
import { describe, expect, it } from 'vitest'
import {
  requireAnyPermission,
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

  it('gives most fresh permissions 30 minutes, but safeguarding, roles and passkey resets five', () => {
    // Confirmed with a passkey ten minutes ago (the founder, 16 December 2026).
    const tenMinutesAgo = eventFor(
      [
        { role: 'secretary', groupId: null },
        { role: 'safeguarding_lead', groupId: null },
      ],
      NOW - 10 * 60,
    )
    expect(requireGroupPermission(tenMinutesAgo, 'submissions.export', YORK).id).toBeTruthy()
    for (const strict of ['safeguarding.read', 'roles.grant', 'passkeys.reset'] as const)
      expect(failure(() => requireGroupPermission(tenMinutesAgo, strict, YORK))).toEqual({
        ok: false,
        error: 'step_up_required',
        confirm: '/api/auth/sign-in?confirm=1',
      })
    const halfAnHourAgo = eventFor([{ role: 'secretary', groupId: null }], NOW - 31 * 60)
    expect(
      failure(() => requireGroupPermission(halfAnHourAgo, 'submissions.export', YORK)),
    ).toEqual({ ok: false, error: 'step_up_required', confirm: '/api/auth/sign-in?confirm=1' })
  })

  it('needs a signed-in actor', () => {
    const none = { context: {} } as unknown as H3Event
    expect(failure(() => requireGroupPermission(none, 'incidents.report', LEEDS))).toEqual({
      ok: false,
      error: 'signed_out',
    })
  })
})

// The permission checks every admin route starts with (plan 5.4, #165): network-wide roles only.
function rolesEvent(roles: P4Role[] | null, { fresh = true } = {}): H3Event {
  if (!roles) return { context: {} } as unknown as H3Event
  const grants = roles.map((role) => ({ role, groupId: null }))
  const access = accessFor(grants)
  const actor: Actor = {
    id: 'mail:usr_testperson',
    personId: null,
    grants,
    address: 'test.person@example.org',
    name: 'Test Person',
    roles,
    permissions: access.permissions,
    inGroup: access.inGroup,
    reassertedAt: fresh ? NOW : null,
  }
  return { context: { actor } } as unknown as H3Event
}

function refusal(run: () => unknown) {
  try {
    run()
  } catch (error) {
    const { statusCode, data } = error as { statusCode: number; data: { error: string } }
    return { statusCode, error: data.error }
  }
  return null
}

describe('requireAnyPermission', () => {
  it('lets in someone holding any one of the permissions', () => {
    expect(requireAnyPermission(rolesEvent(['secretary']), ['forms.edit', 'forms.review']).id).toBe(
      'mail:usr_testperson',
    )
    expect(requireAnyPermission(rolesEvent(['trustee']), ['forms.edit', 'forms.review']).id).toBe(
      'mail:usr_testperson',
    )
  })

  it('refuses someone holding none of them, and someone signed out', () => {
    expect(
      refusal(() =>
        requireAnyPermission(rolesEvent(['treasurer']), ['forms.edit', 'forms.review']),
      ),
    ).toEqual({ statusCode: 403, error: 'forbidden' })
    expect(refusal(() => requireAnyPermission(rolesEvent(null), ['forms.edit']))).toEqual({
      statusCode: 401,
      error: 'signed_out',
    })
  })

  it('refuses a list with a fresh permission unless a passkey check is asked for', () => {
    // A route acting on forms.publish after this check would skip its passkey check (Nadia, #254).
    expect(() =>
      requireAnyPermission(rolesEvent(['secretary']), ['forms.edit', 'forms.publish']),
    ).toThrow('require_any_permission_fresh_in_list')
    expect(() => requireAnyPermission(rolesEvent(['trustee']), ['forms.approve_second'])).toThrow(
      'require_any_permission_fresh_in_list',
    )
    expect(
      refusal(() =>
        requireAnyPermission(
          rolesEvent(['secretary'], { fresh: false }),
          ['forms.edit', 'forms.publish'],
          { fresh: true },
        ),
      ),
    ).toEqual({ statusCode: 403, error: 'step_up_required' })
    expect(
      requireAnyPermission(rolesEvent(['secretary']), ['forms.edit', 'forms.publish'], {
        fresh: true,
      }).id,
    ).toBe('mail:usr_testperson')
  })

  it('uses the strictest passkey window of any permission in the list', () => {
    // Confirmed 10 minutes ago: inside the 30-minute window, outside the 5-minute strict one.
    const event = rolesEvent(['chair', 'trustee'])
    const actor = (event as unknown as { context: { actor: Actor } }).context.actor
    actor.reassertedAt = Math.floor(Date.now() / 1000) - 10 * 60
    expect(requireAnyPermission(event, ['forms.review', 'forms.publish'], { fresh: true }).id).toBe(
      'mail:usr_testperson',
    )
    expect(
      refusal(() => requireAnyPermission(event, ['forms.review', 'roles.grant'], { fresh: true })),
    ).toEqual({ statusCode: 403, error: 'step_up_required' })
  })

  it('asks for a passkey check when told to, and not otherwise', () => {
    expect(
      refusal(() =>
        requireAnyPermission(rolesEvent(['trustee'], { fresh: false }), ['forms.review'], {
          fresh: true,
        }),
      ),
    ).toEqual({ statusCode: 403, error: 'step_up_required' })
    expect(
      refusal(() =>
        requireAnyPermission(rolesEvent(['trustee'], { fresh: false }), [
          'forms.edit',
          'forms.review',
        ]),
      ),
    ).toBeNull()
  })

  it('agrees with requirePermission for a single plain permission', () => {
    for (const roles of [['trustee'], ['secretary'], ['developer']] as P4Role[][])
      expect(refusal(() => requireAnyPermission(rolesEvent(roles), ['forms.edit']))).toEqual(
        refusal(() => requirePermission(rolesEvent(roles), 'forms.edit')),
      )
  })
})
