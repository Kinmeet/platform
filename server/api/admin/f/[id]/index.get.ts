import { defineEventHandler, getRouterParam } from 'h3'
import { findForm, liveVersion, problemsOf, workingVersion } from '../../../../forms/store'
import { refuse } from '../../../../forms/access'
import { requirePermission } from '../../../../utils/auth/actor'
import { useDb } from '../../../../utils/db/env'

/**
 * One form for the builder: its state, the live version, the draft or pending version, and what
 * stops the working version being published (#173). Holds admin-written text only.
 */
export default defineEventHandler(async (event) => {
  requirePermission(event, 'forms.edit')
  const db = useDb(event)
  const form = await findForm(db, getRouterParam(event, 'id') ?? '')
  if (!form) refuse(404, 'not_found')
  const [live, working] = await Promise.all([liveVersion(db, form), workingVersion(db, form.id)])
  return {
    ok: true,
    form,
    live,
    working,
    problems: working ? problemsOf(working.definition, working.settings) : null,
  }
})
