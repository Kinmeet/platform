import { z } from 'zod'
import { takeCeremony } from '../../../../identity/passkeys/ceremonies'
import { verifyPasskey } from '../../../../identity/passkeys/passkeys'
import { recordSignIn, takeRecoveryNotice } from '../../../../identity/people'
import { activeGrants } from '../../../../identity/roles'
import { authConfig } from '../../../../utils/auth/config'
import { safeNext } from '../../../../utils/auth/flow'
import {
  ASSERTION_BODY_CAP,
  PasskeyRefusal,
  authenticationResponse,
  definePasskeyRoute,
  nextPath,
  requireWithinRateLimit,
  takeCeremonyCookie,
} from '../../../../utils/auth/passkey-routes'
import {
  clearSessionCookie,
  endSession,
  sessionToken,
  setSessionCookie,
  startPersonSession,
} from '../../../../utils/auth/sessions'

/**
 * Finishes a passkey sign-in (#232, ADR-0016). Checks the passkey against
 * the challenge this browser was given (once: the ceremony is deleted as it
 * is read), then starts a platform session: 12 hours for a managed account,
 * 7 days for an own-email helper. The session row holds the person's id and
 * nothing about them in clear.
 *
 * Refused for anyone suspended or closed, and for anyone with no role at
 * all. If a recovery link replaced their passkeys since they last signed in,
 * the answer says so, once, so the page can tell them.
 */
export default definePasskeyRoute(
  {
    maxBytes: ASSERTION_BODY_CAP,
    body: z.object({ response: authenticationResponse, next: nextPath }).strict(),
  },
  async (ctx, body) => {
    await requireWithinRateLimit(ctx, 'passkey-sign-in')
    const ceremony = await takeCeremony(ctx.store, {
      binding: takeCeremonyCookie(ctx.event),
      purpose: 'sign_in',
      now: ctx.now,
    })
    if (!ceremony) throw new PasskeyRefusal(400, 'expired')

    const { person } = await verifyPasskey(ctx.store, ctx.config, {
      challenge: ceremony.challenge,
      response: body.response,
      now: ctx.now,
    })
    // A passkey that checks out replaces whatever session this browser had,
    // even if it is then refused for having no role.
    const existing = sessionToken(ctx.event)
    if (existing) await endSession(ctx.db, authConfig(ctx.env), existing)
    if ((await activeGrants(ctx.store, person.id, ctx.now)).length === 0) {
      if (existing) clearSessionCookie(ctx.event)
      throw new PasskeyRefusal(403, 'no_role')
    }
    await recordSignIn(ctx.store, person.id, ctx.now)
    const { token, maxAge } = await startPersonSession(ctx.db, {
      personId: person.id,
      kind: person.kind,
      now: ctx.now,
    })
    setSessionCookie(ctx.event, token, maxAge)
    const recovered = await takeRecoveryNotice(ctx.store, person.id)
    return { next: safeNext(body.next), notice: recovered ? 'recovered' : null }
  },
)
