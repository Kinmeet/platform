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

  it('refuses a list with a fresh permission unless a passkey check is asked for', () => {
    // A route acting on forms.publish after this check would skip its passkey check (Nadia, #254).
    expect(() =>
      requireAnyPermission(eventFor(['secretary']), ['forms.edit', 'forms.publish']),
    ).toThrow('require_any_permission_fresh_in_list')
    expect(() => requireAnyPermission(eventFor(['trustee']), ['forms.approve_second'])).toThrow(
      'require_any_permission_fresh_in_list',
    )
    expect(
      refusal(() =>
        requireAnyPermission(
          eventFor(['secretary'], { fresh: false }),
          ['forms.edit', 'forms.publish'],
          { fresh: true },
        ),
      ),
    ).toEqual({ statusCode: 403, error: 'step_up_required' })
    expect(
      requireAnyPermission(eventFor(['secretary']), ['forms.edit', 'forms.publish'], {
        fresh: true,
      }).id,
    ).toBe('mail:usr_testperson')
  })

  it('asks for a passkey check when told to, and not otherwise', () => {
    expect(
      refusal(() =>
        requireAnyPermission(eventFor(['trustee'], { fresh: false }), ['forms.review'], {
          fresh: true,
        }),
      ),
    ).toEqual({ statusCode: 403, error: 'step_up_required' })
    expect(
      refusal(() =>
        requireAnyPermission(eventFor(['trustee'], { fresh: false }), [
          'forms.edit',
          'forms.review',
        ]),
      ),
    ).toBeNull()
  })

  it('agrees with requirePermission for a single plain permission', () => {
    for (const roles of [['trustee'], ['secretary'], ['developer']] as P4Role[][])
      expect(refusal(() => requireAnyPermission(eventFor(roles), ['forms.edit']))).toEqual(
        refusal(() => requirePermission(eventFor(roles), 'forms.edit')),
      )
  })
})
