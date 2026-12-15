import { z } from 'zod'
import { startCeremony } from '../../../../identity/passkeys/ceremonies'
import { authenticationOptions } from '../../../../identity/passkeys/passkeys'
import {
  SMALL_BODY_CAP,
  definePasskeyRoute,
  requireWithinRateLimit,
  setCeremonyCookie,
} from '../../../../utils/auth/passkey-routes'

/**
 * Starts a passkey sign-in (#232, ADR-0016). Discoverable: the browser
 * offers the passkeys it holds for this site, so nobody types an address
 * and nothing here says whether an account exists. Anyone may call it and
 * each call stores a ceremony row, so it is rate limited like the others.
 */
export default definePasskeyRoute(
  { maxBytes: SMALL_BODY_CAP, body: z.object({}).strict() },
  async (ctx) => {
    await requireWithinRateLimit(ctx, 'passkey-sign-in-start')
    const options = await authenticationOptions(ctx.config)
    const started = await startCeremony(ctx.store, {
      purpose: 'sign_in',
      challenge: options.challenge,
      personId: null,
      now: ctx.now,
    })
    setCeremonyCookie(ctx.event, started.binding)
    return { options }
  },
)
