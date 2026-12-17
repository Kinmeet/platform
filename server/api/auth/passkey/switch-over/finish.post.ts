import { z } from 'zod'
import { takeCeremony } from '../../../../identity/passkeys/ceremonies'
import { enrolPasskey, listPasskeys, revokePasskey } from '../../../../identity/passkeys/passkeys'
import {
  PasskeyRefusal,
  REGISTRATION_BODY_CAP,
  definePasskeyRoute,
  registrationResponse,
  takeCeremonyCookie,
} from '../../../../utils/auth/passkey-routes'
import { switchOverPerson } from '../../../../utils/auth/switch-over'

/**
 * Finishes enrolling a platform passkey from a Kinmeet mail session (#232,
 * ADR-0016). Every condition is checked again, and if a second passkey
 * appeared meanwhile the new one is removed, so this path can only ever
 * give someone their first passkey.
 */
export default definePasskeyRoute(
  {
    maxBytes: REGISTRATION_BODY_CAP,
    body: z.object({ response: registrationResponse }).strict(),
  },
  async (ctx, body) => {
    const ceremony = await takeCeremony(ctx.store, {
      binding: takeCeremonyCookie(ctx.event),
      purpose: 'register',
      now: ctx.now,
    })
    const person = await switchOverPerson(ctx)
    if (!ceremony || ceremony.personId !== person.id) throw new PasskeyRefusal(400, 'expired')
    const passkey = await enrolPasskey(ctx.store, ctx.config, {
      personId: person.id,
      challenge: ceremony.challenge,
      response: body.response,
      now: ctx.now,
    })
    if ((await listPasskeys(ctx.store, person.id)).length !== 1) {
      await revokePasskey(ctx.store, person.id, passkey.id)
      throw new PasskeyRefusal(409, 'already_enrolled')
    }
    return {}
  },
)
