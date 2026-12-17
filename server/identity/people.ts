/**
 * People who sign in (ADR-0016, plan 5.1 and 5.3).
 *
 * Two kinds, as the founder set out on 15 December 2026:
 *
 * - **managed:** anyone with frequent or sensitive access. They sign in as
 *   `name@` (their community name) and must use a passkey.
 * - **own_email:** other helpers. They sign in with the address from their
 *   application and hold only the `helper` role.
 *
 * The public never has a record here, and there are no helper passes.
 *
 * The community name and sign-in address are sealed (ADR-0015). They are
 * opened only by `readPerson`, for a screen that shows them; lookups go
 * through the blind index.
 */
import type { BatchItem } from 'drizzle-orm/batch'
import { and, eq, isNotNull, isNull, ne } from 'drizzle-orm'
import { blindIndex, normaliseAddress } from '../crypto/blind-index'
import { open, seal } from '../crypto/envelope'
import { people, type Person, type PersonKind } from '../db/schema/identity'
import { endSessionsFor } from './sessions'
import { activeDeleteAfter, closedDeleteAfter, invitedDeleteAfter } from './retention'
import { IdentityError, nowSeconds, type IdentityStore } from './store'

/**
 * Local parts that no personal account may take, even before the role inbox
 * exists (#171 R4). Compared after dots are removed, as mail does.
 */
export const reservedMailboxes: ReadonlySet<string> = new Set([
  'chair',
  'secretary',
  'treasurer',
  'trustees',
  'safeguarding',
  'safeguarding-lead',
  'safeguarding-deputy',
  'hello',
  'info',
  'privacy',
  'money',
  'billing',
  'accounts',
  'security',
  'postmaster',
  'abuse',
  'no-reply',
  'noreply',
  'press',
  'groups',
  'admin',
  'trustee',
  'deputy',
  'organisers',
  'volunteers',
  'central-team',
  'help',
  'support',
  'contact',
  'webmaster',
  'hostmaster',
  'mailflare-reports',
])

const MAILBOX = /^[a-z0-9](?:[a-z0-9.-]{0,62}[a-z0-9])?$/
// Deliberately plain: one @, something either side, a dot in the domain, no spaces.
const ADDRESS = /^[^\s@]{1,64}@[^\s@]{1,189}\.[^\s@]{2,63}$/
const CONTROL = /\p{Cc}/u

/** A community name as stored: trimmed, 1 to 60 characters, no control characters. */
export function cleanCallName(value: string): string {
  const name = value.trim().replace(/\s+/g, ' ')
  if (name.length < 1 || name.length > 60 || CONTROL.test(name)) {
    throw new IdentityError('call_name_invalid')
  }
  return name
}

/** A mailbox local part, lower-cased, checked against the shape and the reserved list. */
export function cleanMailbox(value: string): string {
  const local = value.trim().toLowerCase()
  if (!MAILBOX.test(local) || local.includes('..')) throw new IdentityError('mailbox_invalid')
  if (reservedMailboxes.has(local) || reservedMailboxes.has(local.replaceAll('.', ''))) {
    throw new IdentityError('mailbox_invalid')
  }
  return local
}

export function cleanAddress(value: string): string {
  const address = normaliseAddress(value)
  if (address.length > 254 || !ADDRESS.test(address) || CONTROL.test(address)) {
    throw new IdentityError('address_invalid')
  }
  return address
}

export type NewPerson =
  | { kind: 'managed'; callName: string; mailbox: string; domain: string; oidcSub?: string }
  | { kind: 'own_email'; callName: string; address: string }

/** A person with their sealed fields opened, for a screen that shows them. */
export interface OpenPerson {
  id: string
  kind: PersonKind
  callName: string
  loginEmail: string
  mailbox: string | null
  status: Person['status']
  createdAt: number
  lastSignInAt: number | null
}

/**
 * Invites someone: stores them as `invited` until they first sign in. The
 * caller has checked the actor may do this, and sends the sign-in link.
 */
export async function invitePerson(
  store: IdentityStore,
  input: NewPerson,
  actorId: string,
  now: number = nowSeconds(),
  also: (personId: string) => BatchItem<'sqlite'>[] = () => [],
): Promise<string> {
  const id = crypto.randomUUID()
  const callName = cleanCallName(input.callName)
  let mailbox: string | null = null
  let address: string
  if (input.kind === 'managed') {
    mailbox = cleanMailbox(input.mailbox)
    address = cleanAddress(`${mailbox}@${input.domain}`)
  } else {
    address = cleanAddress(input.address)
  }
  const bidx = await blindIndex(store.blindIndexKey, 'login_email', address)

  const clash = await store.db
    .select({ id: people.id })
    .from(people)
    .where(eq(people.loginEmailBidx, bidx))
    .limit(1)
  if (clash.length > 0) throw new IdentityError('address_taken')
  if (mailbox !== null && (await mailboxTaken(store, mailbox))) {
    throw new IdentityError('mailbox_taken')
  }

  await store.db.batch([
    store.db.insert(people).values({
      id,
      kind: input.kind,
      oidcSub: input.kind === 'managed' ? (input.oidcSub ?? null) : null,
      callNameSealed: await seal(
        store.ring,
        { table: 'people', id, column: 'call_name' },
        callName,
      ),
      loginEmailSealed: await seal(
        store.ring,
        { table: 'people', id, column: 'login_email' },
        address,
      ),
      loginEmailBidx: bidx,
      mailboxLocal: mailbox,
      status: 'invited',
      createdAt: now,
      createdBy: actorId,
      deleteAfter: invitedDeleteAfter(now),
    }),
    ...also(id),
  ])
  return id
}

/** Whether a mailbox is taken, comparing with dots removed as mail does. */
async function mailboxTaken(store: IdentityStore, mailbox: string): Promise<boolean> {
  const rows = await store.db
    .select({ mailbox: people.mailboxLocal })
    .from(people)
    .where(eq(people.kind, 'managed'))
  const wanted = mailbox.replaceAll('.', '')
  return rows.some((row) => row.mailbox?.replaceAll('.', '') === wanted)
}

/** The row for a sign-in address, if there is one. Never opens anything. */
export async function findPersonByAddress(
  store: IdentityStore,
  address: string,
): Promise<Person | null> {
  let clean: string
  try {
    clean = cleanAddress(address)
  } catch {
    return null
  }
  const bidx = await blindIndex(store.blindIndexKey, 'login_email', clean)
  const rows = await store.db.select().from(people).where(eq(people.loginEmailBidx, bidx)).limit(1)
  return rows[0] ?? null
}

/** The row for a Kinmeet mail account, while managed accounts sign in through mail. */
export async function findPersonByOidcSub(
  store: IdentityStore,
  sub: string,
): Promise<Person | null> {
  const rows = await store.db.select().from(people).where(eq(people.oidcSub, sub)).limit(1)
  return rows[0] ?? null
}

/**
 * Links a managed account to the Kinmeet mail account that signed in with its
 * address, at the switch-over (ADR-0016). Only an account that isn't linked
 * yet; the column is unique, so one mail account never links two people.
 * Returns the statement, to run in one batch with its audit entry.
 */
export function linkMailAccountStatement(store: IdentityStore, id: string, sub: string) {
  return store.db
    .update(people)
    .set({ oidcSub: sub })
    .where(and(eq(people.id, id), eq(people.kind, 'managed'), isNull(people.oidcSub)))
    .returning({ id: people.id })
}

export async function getPerson(store: IdentityStore, id: string): Promise<Person | null> {
  const rows = await store.db.select().from(people).where(eq(people.id, id)).limit(1)
  return rows[0] ?? null
}

/** Opens a person's sealed fields. Only for a screen that shows them to someone allowed. */
export async function readPerson(store: IdentityStore, row: Person): Promise<OpenPerson> {
  return {
    id: row.id,
    kind: row.kind,
    callName: await open(
      store.ring,
      { table: 'people', id: row.id, column: 'call_name' },
      row.callNameSealed,
    ),
    loginEmail: await open(
      store.ring,
      { table: 'people', id: row.id, column: 'login_email' },
      row.loginEmailSealed,
    ),
    mailbox: row.mailboxLocal,
    status: row.status,
    createdAt: row.createdAt,
    lastSignInAt: row.lastSignInAt,
  }
}

/**
 * Records a successful sign-in: an invitation becomes active, and the
 * deletion date moves on. A suspended or closed person can't sign in, so
 * the caller has refused them before this.
 */
export async function recordSignIn(
  store: IdentityStore,
  id: string,
  now: number = nowSeconds(),
): Promise<void> {
  const result = await store.db
    .update(people)
    .set({ status: 'active', lastSignInAt: now, deleteAfter: activeDeleteAfter(now) })
    .where(and(eq(people.id, id), ne(people.status, 'suspended'), ne(people.status, 'closed')))
    .returning({ id: people.id })
  if (result.length === 0) throw new IdentityError('person_not_found')
}

/**
 * Suspends someone at once (plan 5.5: the safeguarding lead), and ends every
 * session they have (`endSessionsFor`). The deletion date is left as it is,
 * so a suspension never keeps data longer.
 *
 * A suspension takes away every role in effect, but this function doesn't
 * know who asked for it. Suspending the safeguarding lead or deputy needs
 * two people (a trustee requests, the other of the two confirms, ADR-0016),
 * and that check belongs to the route, which knows both actors. Nobody may
 * suspend themselves.
 */
export async function suspendPerson(
  store: IdentityStore,
  id: string,
  now: number = nowSeconds(),
  also: BatchItem<'sqlite'>[] = [],
): Promise<void> {
  // Checked first, so statements in `also` (an audit entry) never run for nothing.
  const row = await getPerson(store, id)
  if (!row || row.status === 'closed') throw new IdentityError('person_not_found')
  const [result] = await store.db.batch([
    store.db
      .update(people)
      .set({ status: 'suspended', suspendedAt: now })
      .where(and(eq(people.id, id), ne(people.status, 'closed')))
      .returning({ id: people.id }),
    ...also,
  ])
  if (result.length === 0) throw new IdentityError('person_not_found')
  await endSessionsFor(store, id)
}

/** Lifts a suspension; the person is active again from their next sign-in. */
export async function unsuspendPerson(
  store: IdentityStore,
  id: string,
  also: BatchItem<'sqlite'>[] = [],
): Promise<void> {
  const row = await getPerson(store, id)
  if (!row || row.status !== 'suspended') throw new IdentityError('person_not_found')
  const [result] = await store.db.batch([
    store.db
      .update(people)
      .set({ status: 'active', suspendedAt: null })
      .where(and(eq(people.id, id), eq(people.status, 'suspended')))
      .returning({ id: people.id }),
    ...also,
  ])
  if (result.length === 0) throw new IdentityError('person_not_found')
}

/**
 * Closes an account when someone leaves (plan 5.5). Their sessions end now
 * (`endSessionsFor`), their roles end the same moment (`endAllRoles`, which
 * the caller runs in the same request, and which itself needs two people for
 * the safeguarding lead's role), and the record is deleted 30 days later
 * (D-47). Call `endAllRoles` first, so a refusal there leaves the account
 * open. Statements in `also` (ending the roles, the audit entry) commit in
 * the same batch.
 */
export async function closePerson(
  store: IdentityStore,
  id: string,
  now: number = nowSeconds(),
  also: BatchItem<'sqlite'>[] = [],
): Promise<void> {
  const row = await getPerson(store, id)
  if (!row || row.status === 'closed') throw new IdentityError('person_not_found')
  const [result] = await store.db.batch([
    store.db
      .update(people)
      .set({ status: 'closed', closedAt: now, deleteAfter: closedDeleteAfter(now) })
      .where(and(eq(people.id, id), ne(people.status, 'closed')))
      .returning({ id: people.id }),
    ...also,
  ])
  if (result.length === 0) throw new IdentityError('person_not_found')
  await endSessionsFor(store, id)
}

/** Whether this person may be signed in at all, before roles are looked at. */
export function canSignIn(row: Pick<Person, 'status'>): boolean {
  return row.status === 'invited' || row.status === 'active'
}

/**
 * The actor ids a person can act as: `person:<id>` once they sign in on the
 * platform, and `mail:<sub>` while they sign in through Kinmeet mail.
 */
export async function actorIdsOf(store: IdentityStore, personId: string): Promise<string[]> {
  const row = await getPerson(store, personId)
  const ids = [`person:${personId}`]
  if (row?.oidcSub) ids.push(`mail:${row.oidcSub}`)
  return ids
}

/** Marks that a recovery link replaced this person's passkeys, for the notice at their next sign-in. */
export async function markRecovered(
  store: IdentityStore,
  id: string,
  now: number = nowSeconds(),
): Promise<void> {
  await store.db.update(people).set({ recoveryNoticeAt: now }).where(eq(people.id, id))
}

/**
 * Whether this person should be told, now, that their passkeys were replaced
 * by a recovery link. Clears the mark, so the notice shows once.
 */
export async function takeRecoveryNotice(store: IdentityStore, id: string): Promise<boolean> {
  const cleared = await store.db
    .update(people)
    .set({ recoveryNoticeAt: null })
    .where(and(eq(people.id, id), isNotNull(people.recoveryNoticeAt)))
    .returning({ id: people.id })
  return cleared.length === 1
}
