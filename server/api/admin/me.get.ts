import { defineEventHandler, setResponseHeader, type H3Event } from 'h3'
import { identityStoreFromEnv } from '../../identity/store'
import { unopenedFor } from '../../safeguarding/view'
import { hasPasskey } from '../../utils/admin/people'
import { isFresh, requireActor, type Actor } from '../../utils/auth/actor'
import { authEnv } from '../../utils/auth/config'

/**
 * Who is signed in, for the admin header (#174): their own address, the name
 * they go by, their roles and permissions, and whether a passkey check is
 * fresh. Behind the admin sign-in. For the safeguarding lead and deputy, how many handed-over
 * items nobody has opened yet (#93); `null` for everyone else. `setUpPasskey` says whether to
 * offer setting up a passkey here (D33).
 */
export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const actor = requireActor(event)
  return {
    ok: true,
    name: actor.name,
    address: actor.address,
    roles: actor.roles,
    permissions: [...actor.permissions],
    // The general 30-minute window. Strict permissions (`freshWindowFor`) may still ask again.
    fresh: isFresh(actor),
    safeguardingUnopened: await unopenedFor(event, actor),
    setUpPasskey: await mayStillSetUpPasskey(event, actor),
  }
})

/**
 * Whether setting up a passkey is still to do (D33). Only a Kinmeet mail session can set one up
 * (the switch-over, #232), and only for someone with no passkey yet: a passkey session already
 * has one. A mail session not yet matched to a person is offered it, as the page links them on
 * the way. The switch-over route checks all of this again.
 */
async function mayStillSetUpPasskey(event: H3Event, actor: Actor): Promise<boolean> {
  if (!actor.id.startsWith('mail:')) return false
  if (actor.personId === null) return true
  const store = await identityStoreFromEnv(authEnv(event))
  // Without the identity store the page itself says what is wrong, so the way to it stays. This
  // only decides whether a link is shown: the switch-over route checks everything again.
  if (!store) return true
  return !(await hasPasskey(store, actor.personId))
}
