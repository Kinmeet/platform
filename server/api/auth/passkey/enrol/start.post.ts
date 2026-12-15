import { z } from 'zod'
import { startCeremony } from '../../../../identity/passkeys/ceremonies'
import { peekEnrolmentLink } from '../../../../identity/passkeys/enrolment'
import { registrationOptions } from '../../../../identity/passkeys/passkeys'
import { canSignIn, getPerson, readPerson } from '../../../../identity/people'
import {
  PasskeyRefusal,
  SMALL_BODY_CAP,
  definePasskeyRoute,
  enrolmentToken,
  requireWithinRateLimit,
  setCeremonyCookie,
} from '../../../../utils/auth/passkey-routes'

/**
 * Starts enrolling a passkey from a one-time enrolment link (#232, ADR-0016
 * "Signing in"): a managed account's first passkey, or a recovery. The link
 * is only looked at here, not used, so a cancelled enrolment can be tried
 * again. The token comes in the body, never in the address, so it never
 * reaches a request log.
 */
export default definePasskeyRoute(
  { maxBytes: SMALL_BODY_CAP, body: z.object({ token: enrolmentToken }).strict() },
  async (ctx, body) => {
    await requireWithinRateLimit(ctx, 'passkey-enrol')
    const link = await peekEnrolmentLink(ctx.store, body.token, ctx.now)
    if (!link) throw new PasskeyRefusal(410, 'link_expired')
    const person = await getPerson(ctx.store, link.personId)
    if (!person || person.kind !== 'managed' || !canSignIn(person)) {
      throw new PasskeyRefusal(403, 'cannot_sign_in')
    }
    // Shown only on the person's own device, by their passkey manager.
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
    return { options, kind: link.kind }
  },
)
