import { z } from 'zod'
import { startCeremony } from '../../../../identity/passkeys/ceremonies'
import { registrationOptions } from '../../../../identity/passkeys/passkeys'
import { readPerson } from '../../../../identity/people'
import {
  SMALL_BODY_CAP,
  definePasskeyRoute,
  setCeremonyCookie,
} from '../../../../utils/auth/passkey-routes'
import { switchOverPerson } from '../../../../utils/auth/switch-over'

/**
 * Starts enrolling a platform passkey from a Kinmeet mail session (#232,
 * ADR-0016). See server/utils/auth/switch-over.ts for who may.
 */
export default definePasskeyRoute(
  { maxBytes: SMALL_BODY_CAP, body: z.object({}).strict() },
  async (ctx) => {
    const person = await switchOverPerson(ctx)
    const open = await readPerson(ctx.store, person)
    const options = await registrationOptions(ctx.store, ctx.config, {
      id: person.id,
      userName: open.loginEmail,
      displayName: open.callName,
    })
    const started = await startCeremony(ctx.store, {
      purpose: 'register',
      challenge: options.challenge,
      personId: person.id,
      now: ctx.now,
    })
    setCeremonyCookie(ctx.event, started.binding)
    return { options }
  },
)
