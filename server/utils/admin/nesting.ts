import type { H3Event } from 'h3'
import { setResponseStatus } from 'h3'
import { boardApprovedRoles } from '../../../shared/auth/board-approval'
import { freshWindowFor } from '../../../shared/auth/permissions'
import { getGroup, rolesConferredBy, type MembershipAuthority } from '../../identity/groups'
import type { IdentityStore } from '../../identity/store'
import { isFresh, type Actor } from '../auth/actor'
import { notFound, refuseOwnGroup, requireHoldsRoles, stepUpRequired } from './people'

/**
 * The checks before putting a group inside a team or taking it out (#395).
 * Everyone in the group gains or loses the team's roles, so it is treated as
 * adding or removing each of them: putting it inside a team carrying a
 * board-approved role is refused, as joining one is (F4); a team carrying roles needs the
 * actor to hold them, `roles.grant` with a fresh passkey, and not to be in
 * the group themselves. Returns the authority to pass on, or `null` once
 * the board-approval refusal has been set.
 */
export async function nestingAuthority(
  event: H3Event,
  store: IdentityStore,
  actor: Actor,
  parentId: string,
  childId: string,
  now: number,
  adding: boolean,
): Promise<MembershipAuthority | null> {
  if (!(await getGroup(store, childId)) || !(await getGroup(store, parentId))) notFound()
  const conferred = await rolesConferredBy(store, parentId, now)
  if (adding && conferred.some((role) => boardApprovedRoles.has(role))) {
    setResponseStatus(event, 400)
    return null
  }
  const fresh =
    actor.permissions.has('roles.grant') && isFresh(actor, undefined, freshWindowFor('roles.grant'))
  if (conferred.length > 0) {
    await refuseOwnGroup(store, actor, childId)
    requireHoldsRoles(actor, conferred)
    if (actor.permissions.has('roles.grant') && !fresh) stepUpRequired()
  }
  return { roleGrant: fresh }
}
