import { z } from 'zod'
import { looksLikeEmailAddress } from '../../../../shared/identity/email-links'
import { requestEmailLink } from '../../../identity/email-links'
import { getPerson, readPerson } from '../../../identity/people'
import { siteOriginOf } from '../../../utils/auth/flow'
import {
  EmailLinkRefusal,
  defineEmailLinkRoute,
  logEmailLinkCode,
  requireWithinNetworkLimit,
} from '../../../utils/auth/email-link-routes'
import { sendFailureCode, signInMailer } from '../../../utils/email/sign-in-link'

/** Every answer takes at least this long, so a sent link can't be told apart by time. */
export const EMAIL_LINK_MIN_RESPONSE_MS = 400

/**
 * Asks for a sign-in link (#232, ADR-0016 "Signing in"). Own-email helpers
 * only: a managed account, a suspended or closed one, or an address with no
 * account gets no email.
 *
 * The answer is the same whatever happens, with the same status and in a
 * similar time (at least `EMAIL_LINK_MIN_RESPONSE_MS`, and the email goes
 * after the answer where the runtime allows), so nobody can find out who
 * helps Kinmeet. The per-person limit gives that same answer too. Only the
 * per-network limit, which never depends on the address, answers 429.
 *
 * Something that isn't shaped like an address (one `@`, with text on both
 * sides) is refused as `bad_request`, as the page refuses it before sending.
 * That is a check of the format only, so it says nothing about who has an
 * account. That is also why that refusal comes straight back, before the
 * minimum time below: its timing depends on what was typed, never on whether
 * anyone has an account.
 *
 * Without the mailer (no `SIGN_IN_EMAIL` binding or sender address) every
 * request answers 503 `unavailable`, for every address alike.
 */
export default defineEmailLinkRoute(
  z.object({ address: z.string().min(3).max(254).refine(looksLikeEmailAddress) }).strict(),
  async (ctx, body) => {
    const started = Date.now()
    const mailer = signInMailer(ctx.env)
    const origin = siteOriginOf(ctx.event, ctx.env)
    if (!mailer || !origin) throw new EmailLinkRefusal(503, 'unavailable')
    await requireWithinNetworkLimit(ctx, 'email-link')

    const outcome = await requestEmailLink(ctx.store, body.address, ctx.now)
    if (outcome.outcome === 'rate_limited') logEmailLinkCode('person_limit')
    if (outcome.outcome === 'send') {
      // Sent to the address held for the person, never to what was typed.
      const person = await getPerson(ctx.store, outcome.personId)
      const to = person ? (await readPerson(ctx.store, person)).loginEmail : null
      const sending = (async () => {
        if (!to) return
        try {
          await mailer.send({ to, origin, token: outcome.token })
        } catch (error) {
          logEmailLinkCode(`send_failed_${sendFailureCode(error)}`)
        }
      })()
      const waitUntil = (
        ctx.event.context as {
          cloudflare?: { context?: { waitUntil?(p: Promise<unknown>): void } }
        }
      ).cloudflare?.context?.waitUntil
      if (waitUntil) waitUntil(sending)
      else await sending
    }

    const left = EMAIL_LINK_MIN_RESPONSE_MS - (Date.now() - started)
    if (left > 0) await new Promise((resolve) => setTimeout(resolve, left))
    return {}
  },
)
