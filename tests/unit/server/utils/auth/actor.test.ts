import type { H3Event } from 'h3'
import { describe, expect, it } from 'vitest'
import {
  requireAnyPermission,
  requirePermission,
  type Actor,
} from '../../../../../server/utils/auth/actor'
import { permissionsFor } from '../../../../../shared/auth/permissions'
import type { P4Role } from '../../../../../shared/privacy/roles'

// The permission checks every admin route starts with (plan 5.4, #165). Made-up ids only.
const NOW = Math.floor(Date.now() / 1000)

function eventFor(roles: P4Role[] | null, { fresh = true } = {}): H3Event {
  const actor: Actor | undefined = roles
    ? {
        id: 'mail:usr_testperson',
        address: 'test.person@example.org',
        name: 'Test Person',
        roles,
        permissions: permissionsFor(roles),
        reassertedAt: fresh ? NOW : null,
      }
    : undefined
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
    expect(requireAnyPermission(eventFor(['secretary']), ['forms.edit', 'forms.review']).id).toBe(
      'mail:usr_testperson',
    )
    expect(requireAnyPermission(eventFor(['trustee']), ['forms.edit', 'forms.review']).id).toBe(
      'mail:usr_testperson',
    )
  })

  it('refuses someone holding none of them, and someone signed out', () => {
    expect(
      refusal(() => requireAnyPermission(eventFor(['treasurer']), ['forms.edit', 'forms.review'])),
    ).toEqual({ statusCode: 403, error: 'forbidden' })
    expect(refusal(() => requireAnyPermission(eventFor(null), ['forms.edit']))).toEqual({
      statusCode: 401,
      error: 'signed_out',
    })
  })

  it('asks for a passkey check when the only way in is a fresh permission, or when told to', () => {
    // A trustee may approve, which is fresh, and holds nothing else on this list.
    expect(
      refusal(() =>
        requireAnyPermission(eventFor(['trustee'], { fresh: false }), [
          'forms.publish',
          'forms.approve_second',
        ]),
      ),
    ).toEqual({ statusCode: 403, error: 'step_up_required' })
    expect(
      refusal(() =>
        requireAnyPermission(eventFor(['trustee'], { fresh: false }), ['forms.review'], {
          fresh: true,
        }),
      ),
    ).toEqual({ statusCode: 403, error: 'step_up_required' })
    // A plain permission on the list is a way in without one.
    expect(
      refusal(() =>
        requireAnyPermission(eventFor(['trustee'], { fresh: false }), [
          'forms.review',
          'forms.approve_second',
        ]),
      ),
    ).toBeNull()
  })

  it('agrees with requirePermission for a single permission', () => {
    for (const roles of [['trustee'], ['secretary'], ['developer']] as P4Role[][])
      expect(refusal(() => requireAnyPermission(eventFor(roles), ['forms.edit']))).toEqual(
        refusal(() => requirePermission(eventFor(roles), 'forms.edit')),
      )
  })
})
