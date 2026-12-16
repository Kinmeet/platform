import { defineEventHandler, setResponseStatus } from 'h3'
import { z } from 'zod'
import { issueEnrolmentLink } from '../../../identity/passkeys/enrolment'
import { invitePerson } from '../../../identity/people'
import { nowSeconds } from '../../../identity/store'
import { requirePermission } from '../../../utils/auth/actor'
import {
  auditEntry,
  checkedBody,
  enrolmentUrl,
  identityCall,
  peopleContext,
} from '../../../utils/admin/people'

const body = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('managed'),
    callName: z.string().max(200),
    mailbox: z.string().max(100),
  }),
  z.object({
    kind: z.literal('own_email'),
    callName: z.string().max(200),
    address: z.string().max(320),
  }),
])

/**
 * Adds a person as `invited` (#230, ADR-0016). A managed account gets a
 * one-time passkey enrolment link at once, shown once to the person adding
 * them, to give out of band; so adding one also needs `passkeys.reset` with a
 * fresh passkey. An own-email account signs in with its address, and its
 * sign-in link comes with email sign-in (#232).
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'people.invite')
  const input = await checkedBody(event, body)
  if (input.kind === 'managed') requirePermission(event, 'passkeys.reset')
  const { store, env } = await peopleContext(event)
  const now = nowSeconds()
  let id: string
  if (input.kind === 'managed') {
    const domain = env.OIDC_ADDRESS_DOMAIN
    if (!domain) {
      setResponseStatus(event, 503)
      return { ok: false, error: 'unavailable' }
    }
    id = await identityCall(() =>
      invitePerson(
        store,
        { kind: 'managed', callName: input.callName, mailbox: input.mailbox, domain },
        actor.id,
        now,
        (personId) => [auditEntry(store, actor, 'invite_person', personId, now)],
      ),
    )
  } else {
    id = await identityCall(() =>
      invitePerson(
        store,
        { kind: 'own_email', callName: input.callName, address: input.address },
        actor.id,
        now,
        (personId) => [auditEntry(store, actor, 'invite_person', personId, now)],
      ),
    )
  }
  if (input.kind !== 'managed') return { ok: true, id, link: null }
  const { token, expiresAt } = await issueEnrolmentLink(
    store,
    { personId: id, kind: 'first', issuedBy: actor.id, now },
    [auditEntry(store, actor, 'issue_enrolment_link', id, now)],
  )
  return { ok: true, id, link: { url: enrolmentUrl(env, event, token), expiresAt } }
})
