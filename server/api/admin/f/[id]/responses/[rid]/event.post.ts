import { defineEventHandler, getRouterParam, readBody, setResponseStatus } from 'h3'
import { readableForm, refuse } from '../../../../../../forms/access'
import { recordEvent } from '../../../../../../forms/responses'
import { versionById } from '../../../../../../forms/store'
import { useDb } from '../../../../../../utils/db/env'

/**
 * Records a reply sent or the outcome told, `{ event: 'replied' | 'outcome_told' }`, which
 * restarts the response's keeping time as its purpose counts it (#173).
 */
export default defineEventHandler(async (event) => {
  const { actor, form } = await readableForm(event, 'submissions.move')
  const db = useDb(event)
  const id = getRouterParam(event, 'rid') ?? ''
  const row = await db
    .prepare(`SELECT version_id FROM forms_responses WHERE id = ? AND form_id = ?`)
    .bind(id, form.id)
    .first<{ version_id: string }>()
  const version = row ? await versionById(db, row.version_id) : null
  if (!version) refuse(404, 'not_found')
  const body = ((await readBody(event)) ?? {}) as Record<string, unknown>
  const result = await recordEvent(db, version, id, body.event, actor.id)
  if (result !== 'recorded')
    setResponseStatus(
      event,
      { not_found: 404, not_counted: 422, not_decided: 409, already_told: 409 }[result],
    )
  return result === 'recorded' ? { ok: true } : { ok: false, error: result }
})
