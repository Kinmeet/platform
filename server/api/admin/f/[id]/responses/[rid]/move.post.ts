import { defineEventHandler, getRouterParam, readBody, setResponseStatus } from 'h3'
import { readableForm, refuse } from '../../../../../../forms/access'
import { moveResponse } from '../../../../../../forms/responses'
import { versionById } from '../../../../../../forms/store'
import { useDb } from '../../../../../../utils/db/env'

/** Moves a response on through its form's stages: `{ transition, reason? }` (#173). */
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
  const result = await moveResponse(
    db,
    version,
    id,
    { transition: body.transition, reason: body.reason },
    {
      id: actor.id,
      canDecide: actor.permissions.has('submissions.decide'),
    },
  )
  if (result !== 'moved')
    setResponseStatus(
      event,
      { not_found: 404, not_open: 409, changed: 409, reason_needed: 422, decide_needed: 403 }[
        result
      ],
    )
  return result === 'moved' ? { ok: true } : { ok: false, error: result }
})
