import { defineEventHandler } from 'h3'
import { issueEnrolmentLink } from '../../../../identity/passkeys/enrolment'
import { activeGrants } from '../../../../identity/roles'
import { requireTwoPeople } from '../../../../identity/rules'
import { nowSeconds } from '../../../../identity/store'
import { requirePermission } from '../../../../utils/auth/actor'
import {
  auditEntry,
  enrolmentUrl,
  hasPasskey,
  idParam,
  identityCall,
  peopleContext,
  refuseSelf,
} from '../../../../utils/admin/people'

/**
 * A fresh one-time passkey enrolment link for a managed account (#230,
 * ADR-0016): their first passkey, or a recovery if they already have one,
 * which replaces every passkey they had once it is used. It replaces any
 * earlier link, lasts 24 hours, and is shown once, to be given out of band,
 * never by email. Needs `passkeys.reset` with a fresh passkey. Resetting the
 * safeguarding lead's or deputy's passkeys needs two people, which this
 * screen does not offer yet, so it is refused.
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'passkeys.reset')
  const id = idParam(event, 'id')
  const { store, env } = await peopleContext(event)
  await refuseSelf(store, actor, id)
  const now = nowSeconds()
  const roles = (await activeGrants(store, id, now)).map((grant) => grant.role)
  const result = await identityCall(async () => {
    requireTwoPeople(roles, actor.id, { confirmedBy: null })
    return issueEnrolmentLink(
      store,
      {
        personId: id,
        kind: (await hasPasskey(store, id)) ? 'recovery' : 'first',
        issuedBy: actor.id,
        now,
      },
      [auditEntry(store, actor, 'issue_enrolment_link', id, now)],
    )
  })
  return {
    ok: true,
    link: { url: enrolmentUrl(env, event, result.token), expiresAt: result.expiresAt },
  }
})
