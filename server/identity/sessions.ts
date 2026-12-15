/**
 * Ending a person's sessions at once (ADR-0016, plan 5.5; #232).
 *
 * Suspending or closing someone, and a recovery link replacing their
 * passkeys, must sign them out everywhere straight away. This deletes their
 * platform sessions, and any Kinmeet mail session matched to them by
 * `oidc_sub` while the bridge is in use. `suspendPerson` and `closePerson`
 * call it themselves, so no caller can forget; the enrolment route calls it
 * after a recovery link is used.
 *
 * A mail session's refresh token is not revoked at Kinmeet mail here: the
 * platform no longer holds it, so it can't be used against the platform.
 */
import { eq, or } from 'drizzle-orm'
import { people } from '../db/schema/identity'
import { sessions } from '../db/schema/sessions'
import type { IdentityStore } from './store'

/** Deletes every session of this person. Returns how many were ended. */
export async function endSessionsFor(
  store: Pick<IdentityStore, 'db'>,
  personId: string,
): Promise<number> {
  const [person] = await store.db
    .select({ oidcSub: people.oidcSub })
    .from(people)
    .where(eq(people.id, personId))
  const mine = eq(sessions.personId, personId)
  const ended = await store.db
    .delete(sessions)
    .where(person?.oidcSub ? or(mine, eq(sessions.subject, `mail:${person.oidcSub}`)) : mine)
    .returning({ idHash: sessions.idHash })
  return ended.length
}
