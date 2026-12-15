import { z } from 'zod'
import { redeemEmailLink } from '../../../identity/email-links'
import { recordSignIn } from '../../../identity/people'
import { activeGrants } from '../../../identity/roles'
import { authConfig } from '../../../utils/auth/config'
import {
  EmailLinkRefusal,
  defineEmailLinkRoute,
  requireWithinNetworkLimit,
} from '../../../utils/auth/email-link-routes'
import { enrolmentToken } from '../../../utils/auth/passkey-routes'
import {
  clearSessionCookie,
  endSession,
  sessionToken,
  setSessionCookie,
  startPersonSession,
} from '../../../utils/auth/sessions'

/**
 * Signs in with an email link (#232, ADR-0016). A POST from the landing
 * page, never the GET of the link itself, so a link preview that opens the
 * URL can't use it up. The link is used once, in the same statement that
 * checks it, and works for 15 minutes.
 *
 * Starts a 7-day own-email session that is never a fresh passkey check.
 * Refused for a managed account, anyone suspended or closed, and anyone with
 * no role at all.
 */
export default defineEmailLinkRoute(
  z.object({ token: enrolmentToken }).strict(),
  async (ctx, body) => {
    await requireWithinNetworkLimit(ctx, 'email-link-sign-in')
    const person = await redeemEmailLink(ctx.store, body.token, ctx.now)

    // A link that checks out replaces whatever session this browser had.
    const existing = sessionToken(ctx.event)
    if (existing) await endSession(ctx.db, authConfig(ctx.env), existing)
    if ((await activeGrants(ctx.store, person.id, ctx.now)).length === 0) {
      if (existing) clearSessionCookie(ctx.event)
      throw new EmailLinkRefusal(403, 'no_role')
    }
    await recordSignIn(ctx.store, person.id, ctx.now)
    const { token, maxAge } = await startPersonSession(ctx.db, {
      personId: person.id,
      kind: person.kind,
      now: ctx.now,
      method: 'email_link',
    })
    setSessionCookie(ctx.event, token, maxAge)
    return { next: '/admin' }
  },
)
