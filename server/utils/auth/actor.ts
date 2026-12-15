/**
 * Who is acting, and what they may do (#174, plan 5.4; ADR-0016).
 *
 * The admin middleware loads the actor for every admin request. Routes then
 * call `requirePermission` for the action they perform; a route that only
 * needs "signed in" calls `requireActor`. Permissions come from P4 roles
 * (shared/auth/permissions.ts): granted in Kinmeet mail for a mail session,
 * or read from `role_assignments` on every request for a platform session.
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
import { getPerson, canSignIn, readPerson } from '../../identity/people'
import { activeGrants, unscopedRoles, type Grant } from '../../identity/roles'
import type { IdentityStore } from '../../identity/store'
import type { Session } from './sessions'

export interface Actor {
  /**
   * Stable id for audit and `updated_by` columns: `mail:<subject>` or
   * `person:<id>`. Never an address.
   */
  id: string
  /**
   * The `people` row: always set for a platform session; for a Kinmeet mail
   * session, set when it is matched to a person by `oidc_sub`, otherwise null.
   * Use it (or `actorIdsOf`) to treat both of someone's sessions as one person.
   */
  personId: string | null
  /** Every role held, with its local-group scope (#231). Mail roles are unscoped. */
  grants: Grant[]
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
    personId: null,
    grants: session.roles.map((role) => ({ role, groupId: null })),
    address: session.address,
    name: session.name,
    roles: session.roles,
    permissions: permissionsFor(session.roles),
    reassertedAt: session.reassertedAt,
  }
}

/**
 * The actor for a platform session, built from `people` and
 * `role_assignments` now, so an ended role or a suspension takes effect on
 * the very next request. Returns null when the person can no longer sign in
 * (suspended, closed or gone) or holds no role at all; the caller then ends
 * the session. The name and address are opened from their sealed columns
 * only to show them to the person themselves.
 */
export async function personActor(
  store: IdentityStore,
  session: Session,
  now: number = Math.floor(Date.now() / 1000),
): Promise<Actor | null> {
  if (!session.personId) return null
  const row = await getPerson(store, session.personId)
  if (!row || !canSignIn(row)) return null
  const grants = await activeGrants(store, row.id, now)
  if (grants.length === 0) return null
  const roles = unscopedRoles(grants)
  const open = await readPerson(store, row)
  return {
    id: session.subject,
    personId: row.id,
    grants,
    address: open.loginEmail,
    name: open.callName,
    roles,
    permissions: permissionsFor(roles),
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
  if ((fresh || freshPermissions.has(permission)) && !isFresh(actor)) {
    throw createError({
      statusCode: 403,
      data: { ok: false, error: 'step_up_required', confirm: CONFIRM_PATH },
    })
  }
  return actor
}
