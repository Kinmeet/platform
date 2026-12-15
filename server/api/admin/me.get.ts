import { defineEventHandler, setResponseHeader } from 'h3'
import { isFresh, requireActor } from '../../utils/auth/actor'

/**
 * Who is signed in, for the admin header (#174): their own address, the name
 * they go by, their roles and permissions, and whether a passkey check is
 * fresh. Behind the admin sign-in.
 */
export default defineEventHandler((event) => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const actor = requireActor(event)
  return {
    ok: true,
    name: actor.name,
    address: actor.address,
    roles: actor.roles,
    permissions: [...actor.permissions],
    fresh: isFresh(actor),
  }
})
