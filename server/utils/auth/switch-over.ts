/**
 * Enrolling a platform passkey from a Kinmeet mail session, at the
 * switch-over (#232, ADR-0016 "Signing in").
 *
 * A managed account still signed in through Kinmeet mail may enrol its
 * platform passkey from that session, so nobody needs an enrolment link to
 * move across. Only while all of this holds:
 *
 * - the session is a Kinmeet mail session, matched to a `people` row by
 *   `oidc_sub`, for a managed account that can sign in;
 * - mail signed them in with two steps (`amr`), within the last 5 minutes;
 * - the person has no platform passkey yet.
 *
 * These routes are removed at the switch-over, with ADR-0012's client code.
 */
import { isTwoStep } from './oidc'
import { CONFIRM_PATH } from './actor'
import { PasskeyRefusal, type PasskeyContext } from './passkey-routes'
import { lookUpActor } from '../admin/guard'
import { authConfig } from './config'
import { listPasskeys } from '../../identity/passkeys/passkeys'
import { canSignIn, findPersonByOidcSub } from '../../identity/people'
import type { Person } from '../../db/schema/identity'

/** How recent the mail sign-in must be: 5 minutes, as for the passkey re-check. */
export const SWITCH_OVER_FRESH_SECONDS = 5 * 60

const MAIL_PREFIX = 'mail:'

/** The person who may enrol from this mail session now, or a refusal. */
export async function switchOverPerson(ctx: PasskeyContext): Promise<Person> {
  const found = await lookUpActor(ctx.event, {
    db: ctx.db,
    config: authConfig(ctx.env),
    store: ctx.store,
  })
  if (found.status === 'unavailable') throw new PasskeyRefusal(503, 'unavailable')
  if (found.status === 'signed_out') throw new PasskeyRefusal(401, 'signed_out')
  const { session } = found
  if (session.personId !== null || !session.subject.startsWith(MAIL_PREFIX)) {
    throw new PasskeyRefusal(403, 'not_a_mail_session')
  }
  const person = await findPersonByOidcSub(ctx.store, session.subject.slice(MAIL_PREFIX.length))
  if (!person || person.kind !== 'managed' || !canSignIn(person)) {
    throw new PasskeyRefusal(403, 'not_matched')
  }
  if ((await listPasskeys(ctx.store, person.id)).length > 0) {
    throw new PasskeyRefusal(409, 'already_enrolled')
  }
  if (!isTwoStep(session.amr) || ctx.now - session.authTime > SWITCH_OVER_FRESH_SECONDS) {
    throw new PasskeyRefusal(403, 'not_fresh', { confirm: CONFIRM_PATH })
  }
  return person
}
