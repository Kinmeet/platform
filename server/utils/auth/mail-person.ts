/**
 * Keeps a People record in step with each Kinmeet mail sign-in, while
 * managed accounts still sign in through mail (the founder, 17 December
 * 2026). Without it, the first admin had to add themselves under People
 * before they could set up a passkey, behind the passkey re-check that a
 * mail session can't pass easily.
 *
 * On every new mail sign-in (never the passkey re-check):
 *
 * - the person linked to this mail account is used; otherwise
 * - the managed account with the address mail vouched for is linked, if it
 *   isn't linked yet and has no passkey (as the switch-over does); otherwise
 * - if nobody has that address, a managed account is made for it, already
 *   linked.
 *
 * The sign-in counts as the person's sign-in (`recordSignIn`), so the account
 * is active and its deletion date moves on. While the person has no platform
 * passkey, mail is where their roles are set: each mail role the platform may
 * copy is granted to them if they don't hold it yet, and a role this mail
 * account granted that mail no longer gives is ended. Grants made on the
 * platform are never touched. Roles that need a second person
 * (`twoPersonRoles`), a board approval (F4) or a local group are never copied:
 * those are granted on the platform. Once the person has a passkey, the
 * platform is where their roles are kept.
 *
 * Each change is audited as the mail account (`mail:<sub>`), the way the
 * switch-over is. A failure here is logged and never stops the sign-in.
 */
import { boardApprovedRoles } from '../../../shared/auth/board-approval'
import type { P4Role } from '../../../shared/privacy/roles'
import { listPasskeys } from '../../identity/passkeys/passkeys'
import {
  canSignIn,
  cleanCallName,
  findPersonByAddress,
  findPersonByOidcSub,
  invitePerson,
  linkMailAccountStatement,
  recordSignIn,
} from '../../identity/people'
import { and, eq, gt, isNull, or } from 'drizzle-orm'
import { roleAssignments } from '../../db/schema/identity'
import {
  activeGrants,
  endRole,
  grantRoleToPerson,
  groupScopedRoles,
  twoPersonRoles,
} from '../../identity/roles'
import { IdentityError, type IdentityStore } from '../../identity/store'
import type { Person } from '../../db/schema/identity'
import { auditEntry, linkAuditEntry } from '../admin/people'
import type { IdClaims } from './oidc'
import { subjectId } from './sessions'

/** Whether a mail role is copied onto the person: see the module comment. */
export function copiedFromMail(role: P4Role): boolean {
  return !twoPersonRoles.has(role) && !groupScopedRoles.has(role) && !boardApprovedRoles.has(role)
}

/**
 * Finds, links or makes the person for this mail sign-in, records the
 * sign-in and copies their mail roles. The caller has checked the sign-in is
 * admissible (two steps, an address on our domain, at least one role).
 */
export async function syncMailPerson(
  store: IdentityStore,
  input: { claims: IdClaims; roles: readonly P4Role[]; domain: string; now: number },
): Promise<void> {
  try {
    const person = await personFor(store, input)
    if (!person || person.kind !== 'managed' || !canSignIn(person)) return
    await recordSignIn(store, person.id, input.now)
    if ((await listPasskeys(store, person.id)).length > 0) return
    await syncRoles(store, person.id, input)
  } catch (error) {
    const code = error instanceof IdentityError ? error.code : 'unexpected'
    console.error(JSON.stringify({ code: 'mail_person_sync_failed', reason: code }))
  }
}

async function personFor(
  store: IdentityStore,
  { claims, domain, now }: { claims: IdClaims; domain: string; now: number },
): Promise<Person | null> {
  const linked = await findPersonByOidcSub(store, claims.sub)
  if (linked) return linked
  const actor = { id: subjectId(claims.sub) }
  const existing = await findPersonByAddress(store, claims.email)
  if (existing) {
    if (existing.kind !== 'managed' || existing.oidcSub !== null || !canSignIn(existing)) {
      return null
    }
    if ((await listPasskeys(store, existing.id)).length > 0) return null
    const [done] = await store.db.batch([
      linkMailAccountStatement(store, existing.id, claims.sub),
      linkAuditEntry(store, actor, existing.id, claims.sub, now),
    ])
    return done.length === 1 ? { ...existing, oidcSub: claims.sub } : null
  }
  const mailbox = claims.email.slice(0, claims.email.lastIndexOf('@'))
  // A name the People page would refuse (too long, say) falls back to the mailbox.
  let callName = mailbox
  try {
    callName = cleanCallName(claims.name)
  } catch {
    // keep the mailbox
  }
  const id = await invitePerson(
    store,
    { kind: 'managed', callName, mailbox, domain, oidcSub: claims.sub },
    actor.id,
    now,
    (personId) => [auditEntry(store, actor, 'invite_person', personId, now)],
  )
  return findPersonByOidcSub(store, claims.sub).then((row) => (row?.id === id ? row : null))
}

/**
 * Keeps the person's copied roles in step with mail: grants each copyable mail role they don't
 * hold yet, and ends each role this mail account granted that mail no longer gives. A grant made
 * on the platform (any other `granted_by`) is never ended here.
 */
async function syncRoles(
  store: IdentityStore,
  personId: string,
  { claims, roles, now }: { claims: IdClaims; roles: readonly P4Role[]; now: number },
): Promise<void> {
  const actor = { id: subjectId(claims.sub) }
  const fromMail = new Set(roles.filter(copiedFromMail))
  const copied = await store.db
    .select({ id: roleAssignments.id, role: roleAssignments.role })
    .from(roleAssignments)
    .where(
      and(
        eq(roleAssignments.personId, personId),
        eq(roleAssignments.grantedBy, actor.id),
        or(isNull(roleAssignments.endsAt), gt(roleAssignments.endsAt, now)),
      ),
    )
  for (const grant of copied) {
    if (fromMail.has(grant.role as P4Role)) continue
    await endRole(store, grant.id, actor.id, now, {}, [
      auditEntry(store, actor, 'end_role', grant.id, now),
    ])
  }
  const held = new Set(
    (await activeGrants(store, personId, now))
      .filter((grant) => grant.groupId === null)
      .map((grant) => grant.role),
  )
  for (const role of fromMail) {
    if (held.has(role)) continue
    await grantRoleToPerson(store, personId, { role }, actor.id, now, (assignmentId) => [
      auditEntry(store, actor, 'grant_role', assignmentId, now),
    ])
  }
}
