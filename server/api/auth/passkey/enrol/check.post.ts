import { z } from 'zod'
import { peekEnrolmentLink } from '../../../../identity/passkeys/enrolment'
import { canSignIn, getPerson } from '../../../../identity/people'
import {
  PasskeyRefusal,
  SMALL_BODY_CAP,
  definePasskeyRoute,
  enrolmentToken,
  requireWithinRateLimit,
} from '../../../../utils/auth/passkey-routes'

/**
 * Says what an enrolment link will do, before the passkey dialog opens (#232,
 * ADR-0016; ask C8): `first` for a first passkey, `recovery` for one that
 * replaces every passkey the person has. The page uses it to warn about a
 * recovery, and ask the person to confirm, before anything starts.
 *
 * It answers exactly as `enrol/start` does for the same link (the same
 * refusals, in the same order, from the same rate limit bucket), but starts
 * no ceremony, sets no cookie, uses nothing up and reads nothing about the
 * person beyond whether they can sign in. So it tells the holder of a link
 * nothing that pressing the button would not.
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
    return { kind: link.kind }
  },
)
