import { z } from 'zod'
import { startCeremony } from '../../../../identity/passkeys/ceremonies'
import { authenticationOptions } from '../../../../identity/passkeys/passkeys'
import {
  SMALL_BODY_CAP,
  definePasskeyRoute,
  setCeremonyCookie,
} from '../../../../utils/auth/passkey-routes'

/**
 * Starts a passkey sign-in (#232, ADR-0016). Discoverable: the browser
 * offers the passkeys it holds for this site, so nobody types an address
 * and nothing here says whether an account exists.
 */
export default definePasskeyRoute(
  { maxBytes: SMALL_BODY_CAP, body: z.object({}).strict() },
  async (ctx) => {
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
