import { defineEventHandler, getRouterParam, setResponseHeader, setResponseStatus } from 'h3'
import { requirePermission } from '../../../../utils/auth/actor'
import { listFormSubmissions, recordFormView } from '../../../../utils/db/admin'
import { useDb } from '../../../../utils/db/env'

/**
 * One form's submissions, newest first, each labelled by the version it was
 * sent on (#160). Behind the admin sign-in (#174). The view is recorded before anything is
 * read, so a list is never served unless its audit entry was written (#51).
 */
export default defineEventHandler(async (event) => {
  const { id: sub } = requirePermission(event, 'submissions.read')
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const db = useDb(event)
  const formId = getRouterParam(event, 'id') ?? ''
  if (!(await recordFormView(db, formId, sub))) {
    setResponseStatus(event, 404)
    return { ok: false, error: 'not_found' }
  }
  return { ok: true, submissions: await listFormSubmissions(db, formId) }
})
