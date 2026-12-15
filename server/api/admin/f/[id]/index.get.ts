import { defineEventHandler, getRouterParam } from 'h3'
import { findForm, liveVersion, problemsOf, workingVersion } from '../../../../forms/store'
import { refuse } from '../../../../forms/access'
import { requirePermission } from '../../../../utils/auth/actor'
import { useDb } from '../../../../utils/db/env'

/**
 * One form for the builder: its state, the live version, the draft or pending version, what
 * stops the working version being published, and the revision a save starts from (#173). Holds
 * admin-written text only. A first save after a publish must carry the live version's revision
 * (`saveDraft`), so `revision` is the working version's, else the live one's, else 0.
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
    revision: working?.editRevision ?? live?.editRevision ?? 0,
    problems: working ? problemsOf(working.definition, working.settings) : null,
  }
})
