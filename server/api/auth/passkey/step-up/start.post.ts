import { z } from 'zod'
import { startCeremony } from '../../../../identity/passkeys/ceremonies'
import { authenticationOptions } from '../../../../identity/passkeys/passkeys'
import {
  SMALL_BODY_CAP,
  definePasskeyRoute,
  requirePlatformActor,
  setCeremonyCookie,
} from '../../../../utils/auth/passkey-routes'

/**
 * Starts the passkey re-check before a sensitive action (#232, ADR-0016
 * "Step-up"), for someone signed in with a platform passkey. The ceremony is
 * tied to them, so only their own passkey can finish it.
 */
export default definePasskeyRoute(
  { maxBytes: SMALL_BODY_CAP, body: z.object({}).strict() },
  async (ctx) => {
    const { personId } = await requirePlatformActor(ctx)
    const options = await authenticationOptions(ctx.config)
    const started = await startCeremony(ctx.store, {
      purpose: 'step_up',
      challenge: options.challenge,
      personId,
      now: ctx.now,
    })
    setCeremonyCookie(ctx.event, started.binding)
    return { options }
  },
)
