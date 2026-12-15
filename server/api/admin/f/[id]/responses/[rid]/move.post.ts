import { defineEventHandler, getRouterParam, readBody, setResponseStatus } from 'h3'
import { readableForm, refuse } from '../../../../../../forms/access'
import { moveResponse } from '../../../../../../forms/responses'
import { versionById } from '../../../../../../forms/store'
import { requireAnyPermission } from '../../../../../../utils/auth/actor'
import { useDb } from '../../../../../../utils/db/env'

/**
 * Moves a response on through its form's stages: `{ transition, reason? }` (#173). An ordinary
 * move needs `submissions.move`, and a move to an outcome needs `submissions.decide`, so someone
 * who only decides, such as a trustee in the chair, can record an outcome (FE-03). Either way they
 * must be one of the form's readers.
 */
export default defineEventHandler(async (event) => {
  const gate = requireAnyPermission(event, ['submissions.move', 'submissions.decide'])
  const canMove = gate.permissions.has('submissions.move')
  const { actor, form } = await readableForm(
    event,
    canMove ? 'submissions.move' : 'submissions.decide',
  )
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
      canMove,
      canDecide: actor.permissions.has('submissions.decide'),
    },
  )
  if (result !== 'moved')
    setResponseStatus(
      event,
      {
        not_found: 404,
        not_open: 409,
        changed: 409,
        reason_needed: 422,
        decide_needed: 403,
        move_needed: 403,
      }[result],
    )
  return result === 'moved' ? { ok: true } : { ok: false, error: result }
})
