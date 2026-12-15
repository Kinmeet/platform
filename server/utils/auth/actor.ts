/**
 * Who is acting, and what they may do (#174, plan 5.4).
 *
 * The admin middleware loads the actor for every admin request. Routes then
 * call `requirePermission` for the action they perform, or
 * `requireAnyPermission` where more than one permission leads in; a route that
 * only needs "signed in" calls `requireActor`. Permissions come from P4 roles
 * granted in Kinmeet mail (shared/auth/permissions.ts).
 */
import type { H3Event } from 'h3'
import { createError } from 'h3'
import {
  FRESH_WITHIN_SECONDS,
  freshPermissions,
  permissionsFor,
  type Permission,
} from '../../../shared/auth/permissions'
import type { P4Role } from '../../../shared/privacy/roles'
import type { Session } from './sessions'

export interface Actor {
  /** Stable id for audit and `updated_by` columns (`mail:<subject>`). Never an address. */
  id: string
  /** Their own name@ address. Shown to them; never written to the audit log. */
  address: string
  /** The name they go by in the community. */
  name: string
  roles: P4Role[]
  permissions: ReadonlySet<Permission>
  /** When they last confirmed with a passkey (Unix seconds), or null. */
  reassertedAt: number | null
}

/** Where to send the browser for the passkey re-check; the page adds `&next=<its path>`. */
export const CONFIRM_PATH = '/api/auth/sign-in?confirm=1'

export function actorFromSession(session: Session): Actor {
  return {
    id: session.subject,
    address: session.address,
    name: session.name,
    roles: session.roles,
    permissions: permissionsFor(session.roles),
    reassertedAt: session.reassertedAt,
  }
}

/** The signed-in actor, or a 401. */
export function requireActor(event: H3Event): Actor {
  const actor = event.context.actor as Actor | undefined
  if (!actor) {
    throw createError({ statusCode: 401, data: { ok: false, error: 'signed_out' } })
  }
  return actor
}

export function isFresh(actor: Actor, now: number = Math.floor(Date.now() / 1000)): boolean {
  return actor.reassertedAt !== null && now - actor.reassertedAt <= FRESH_WITHIN_SECONDS
}

/**
 * The actor, if they hold the permission; otherwise a 403. A fresh
 * permission, or `{ fresh: true }`, also needs a passkey check within the
 * last five minutes: without one the 403 says `step_up_required` and where
 * to confirm.
 */
export function requirePermission(
  event: H3Event,
  permission: Permission,
  { fresh = false }: { fresh?: boolean } = {},
): Actor {
  const actor = requireActor(event)
  if (!actor.permissions.has(permission)) {
    throw createError({ statusCode: 403, data: { ok: false, error: 'forbidden' } })
  }
  if ((fresh || freshPermissions.has(permission)) && !isFresh(actor)) throw stepUp()
  return actor
}

/**
 * The actor, if they hold at least one of the permissions; otherwise a 403. For a route that more
 * than one permission leads into, such as reading a form to edit it or to review it; the route
 * then looks at `actor.permissions` for what each one lets them do.
 *
 * A fresh permission does not belong in the list: a route acting on it after this check would
 * skip its passkey check for someone who also holds a plain one (Nadia, #254). Check it with
 * `requirePermission`, or pass `{ fresh: true }` to ask for a passkey check whatever they hold.
 * A list with a fresh permission and no `{ fresh: true }` throws, as a mistake in the route.
 */
export function requireAnyPermission(
  event: H3Event,
  anyOf: readonly Permission[],
  { fresh = false }: { fresh?: boolean } = {},
): Actor {
  if (!fresh && anyOf.some((permission) => freshPermissions.has(permission))) {
    throw new Error('require_any_permission_fresh_in_list')
  }
  const actor = requireActor(event)
  if (!anyOf.some((permission) => actor.permissions.has(permission))) {
    throw createError({ statusCode: 403, data: { ok: false, error: 'forbidden' } })
  }
  if (fresh && !isFresh(actor)) throw stepUp()
  return actor
}

function stepUp() {
  return createError({
    statusCode: 403,
    data: { ok: false, error: 'step_up_required', confirm: CONFIRM_PATH },
  })
}
