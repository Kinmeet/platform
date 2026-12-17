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
 * A mail sign-in now links or makes the person itself (`mail-person.ts`).
 * This is the fallback for a mail session that started before that. The
 * first time such a session comes here, it is linked to the managed account
 * whose sign-in address is the one Kinmeet mail vouched for, if that account
 * isn't linked yet and has no passkey. The link and its audit entry are
 * written together, and the entry only if the link was made. With no such
 * account the refusal says so, and tells someone who can add people that
 * they can add themselves (the first admin has nobody else to ask).
 *
 * These routes are removed at the switch-over, with ADR-0012's client code.
 */
import { isTwoStep } from './oidc'
import { CONFIRM_PATH } from './actor'
import { PasskeyRefusal, type PasskeyContext } from './passkey-routes'
import { lookUpActor } from '../admin/guard'
import { authConfig } from './config'
import { listPasskeys } from '../../identity/passkeys/passkeys'
import {
  canSignIn,
  findPersonByAddress,
  findPersonByOidcSub,
  linkMailAccountStatement,
} from '../../identity/people'
import { knownRoles, permissionsFor } from '../../../shared/auth/permissions'
import { linkAuditEntry } from '../admin/people'
import type { Person } from '../../db/schema/identity'

/** How recent the mail sign-in must be: 5 minutes, as for the passkey re-check. */
export const SWITCH_OVER_FRESH_SECONDS = 5 * 60

const MAIL_PREFIX = 'mail:'

/** Where someone who may add people adds an account, their own included. */
export const ADD_PERSON_PATH = '/admin/people/new'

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
  if (!isTwoStep(session.amr) || ctx.now - session.authTime > SWITCH_OVER_FRESH_SECONDS) {
    throw new PasskeyRefusal(403, 'not_fresh', { confirm: CONFIRM_PATH })
  }
  const sub = session.subject.slice(MAIL_PREFIX.length)
  const person =
    (await findPersonByOidcSub(ctx.store, sub)) ??
    (await linkByAddress(ctx, sub, session.subject, session.address))
  if (!person) {
    const mayAdd = permissionsFor(knownRoles(session.roles)).has('people.invite')
    throw new PasskeyRefusal(403, 'not_matched', mayAdd ? { add_people: ADD_PERSON_PATH } : {})
  }
  // Defensive: a mail session for an account that can't sign in is already
  // signed out, and only managed accounts carry a mail link.
  if (person.kind !== 'managed' || !canSignIn(person)) {
    throw new PasskeyRefusal(403, 'cannot_sign_in')
  }
  if ((await listPasskeys(ctx.store, person.id)).length > 0) {
    throw new PasskeyRefusal(409, 'already_enrolled')
  }
  return person
}

/**
 * Links the managed account with this sign-in address to the mail account,
 * if it has no link and no passkey yet. Null when there is nothing to link.
 */
async function linkByAddress(
  ctx: PasskeyContext,
  sub: string,
  actorId: string,
  address: string,
): Promise<Person | null> {
  if (!address) return null
  const person = await findPersonByAddress(ctx.store, address)
  if (!person || person.kind !== 'managed' || person.oidcSub !== null || !canSignIn(person)) {
    return null
  }
  if ((await listPasskeys(ctx.store, person.id)).length > 0) return null
  const [linked] = await ctx.store.db.batch([
    linkMailAccountStatement(ctx.store, person.id, sub),
    linkAuditEntry(ctx.store, { id: actorId }, person.id, sub, ctx.now),
  ])
  if (linked.length !== 1) return null
  return { ...person, oidcSub: sub }
}
