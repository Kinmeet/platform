import { defineEventHandler } from 'h3'
import { listForms } from '../../../forms/store'
import { requireAnyPermission } from '../../../utils/auth/actor'
import { useDb } from '../../../utils/db/env'

/**
 * Every ADR-0011 form, for the builder's list (#173) and the admin areas (#321): names, states,
 * purposes and counts only, never a response or an answer. Editors also get the day the oldest
 * waiting response arrived, and the day of the oldest still waiting for a reply, for the overview
 * (#388, D31); a reviewer without `forms.edit` does not, as
 * they may not read responses (Ezra, #388). Someone who reviews without editing
 * (`forms.review`, #165) sees only the forms waiting for a second approver. `canCreate` tells the
 * screen whether to offer a new form.
 */
export default defineEventHandler(async (event) => {
  const actor = requireAnyPermission(event, ['forms.edit', 'forms.review'])
  const pendingOnly = !actor.permissions.has('forms.edit')
  return {
    ok: true,
    canCreate: actor.permissions.has('forms.create'),
    forms: (await listForms(useDb(event), { pendingOnly })).map(
      ({ oldestWaitingAt, oldestUnrepliedAt, ...form }) =>
        pendingOnly ? form : { ...form, oldestWaitingAt, oldestUnrepliedAt },
    ),
  }
})
