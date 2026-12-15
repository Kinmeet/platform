import { z } from 'zod'
import { takeCeremony } from '../../../../identity/passkeys/ceremonies'
import { peekEnrolmentLink, useEnrolmentLink } from '../../../../identity/passkeys/enrolment'
import { enrolPasskey, revokePasskey } from '../../../../identity/passkeys/passkeys'
import { markRecovered } from '../../../../identity/people'
import { endSessionsFor } from '../../../../identity/sessions'
import {
  PasskeyRefusal,
  REGISTRATION_BODY_CAP,
  definePasskeyRoute,
  enrolmentToken,
  registrationResponse,
  takeCeremonyCookie,
} from '../../../../utils/auth/passkey-routes'

/**
 * Finishes enrolling a passkey from an enrolment link (#232, ADR-0016).
 *
 * The new passkey is checked and stored first, then the link is used, so a
 * failed enrolment leaves the link usable. If the link was used meanwhile,
 * the new passkey is removed again. A recovery link also revokes every other
 * passkey the person had, ends all their sessions at once, and marks them to
 * be told at their next sign-in. The person then signs in with the new
 * passkey; this route does not sign them in.
 */
export default definePasskeyRoute(
  {
    maxBytes: REGISTRATION_BODY_CAP,
    body: z.object({ token: enrolmentToken, response: registrationResponse }).strict(),
  },
  async (ctx, body) => {
    const ceremony = await takeCeremony(ctx.store, {
      binding: takeCeremonyCookie(ctx.event),
      purpose: 'register',
      now: ctx.now,
    })
    if (!ceremony?.personId) throw new PasskeyRefusal(400, 'expired')
    const link = await peekEnrolmentLink(ctx.store, body.token, ctx.now)
    if (!link) throw new PasskeyRefusal(410, 'link_expired')
    if (link.personId !== ceremony.personId) throw new PasskeyRefusal(400, 'expired')

    const passkey = await enrolPasskey(ctx.store, ctx.config, {
      personId: link.personId,
      challenge: ceremony.challenge,
      response: body.response,
      now: ctx.now,
    })
    let used
    try {
      used = await useEnrolmentLink(ctx.store, body.token, {
        personId: link.personId,
        keepPasskeyId: passkey.id,
        now: ctx.now,
      })
    } catch (error) {
      await revokePasskey(ctx.store, link.personId, passkey.id)
      throw error
    }
    if (used.kind === 'recovery') {
      await endSessionsFor(ctx.store, used.personId)
      await markRecovered(ctx.store, used.personId, ctx.now)
    }
    return { kind: used.kind }
  },
)
