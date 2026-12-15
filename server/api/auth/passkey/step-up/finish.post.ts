import { z } from 'zod'
import { takeCeremony } from '../../../../identity/passkeys/ceremonies'
import { verifyPasskey } from '../../../../identity/passkeys/passkeys'
import { safeNext } from '../../../../utils/auth/flow'
import {
  ASSERTION_BODY_CAP,
  PasskeyRefusal,
  authenticationResponse,
  definePasskeyRoute,
  nextPath,
  requirePlatformActor,
  takeCeremonyCookie,
} from '../../../../utils/auth/passkey-routes'
import { recordPersonReassertion } from '../../../../utils/auth/sessions'

/**
 * Finishes the passkey re-check (#232, ADR-0016 "Step-up"). Only a passkey
 * of the signed-in person counts; anyone else's, even a valid one, is
 * refused. On success the session's `reasserted_at` is now, so permissions
 * that need a fresh passkey work for the next five minutes.
 */
export default definePasskeyRoute(
  {
    maxBytes: ASSERTION_BODY_CAP,
    body: z.object({ response: authenticationResponse, next: nextPath }).strict(),
  },
  async (ctx, body) => {
    const { personId, session } = await requirePlatformActor(ctx)
    const ceremony = await takeCeremony(ctx.store, {
      binding: takeCeremonyCookie(ctx.event),
      purpose: 'step_up',
      now: ctx.now,
    })
    if (!ceremony || ceremony.personId !== personId) throw new PasskeyRefusal(400, 'expired')
    await verifyPasskey(ctx.store, ctx.config, {
      challenge: ceremony.challenge,
      response: body.response,
      personId,
      now: ctx.now,
    })
    if (!(await recordPersonReassertion(ctx.db, session, ctx.now))) {
      throw new PasskeyRefusal(401, 'signed_out')
    }
    return { next: safeNext(body.next) }
  },
)
