import { defineEventHandler, setResponseHeader } from 'h3'
import { unopenedFor } from '../../safeguarding/view'
import { isFresh, requireActor } from '../../utils/auth/actor'

/**
 * Who is signed in, for the admin header (#174): their own address, the name
 * they go by, their roles and permissions, and whether a passkey check is
 * fresh. Behind the admin sign-in. For the safeguarding lead and deputy, how many handed-over
 * items nobody has opened yet (#93); `null` for everyone else.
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
  }
})
