import { defineEventHandler } from 'h3'
import { readableForm } from '../../../../../forms/access'
import { listResponses } from '../../../../../forms/responses'
import { useDb } from '../../../../../utils/db/env'

/**
 * A form's responses, newest first: ids, stages and dates only (#173). Audited. `can` tells the
 * screen which actions to offer the reader; every action's route checks again (#254).
 */
export default defineEventHandler(async (event) => {
  const { actor, form } = await readableForm(event, 'submissions.read')
  const has = (permission: Parameters<typeof actor.permissions.has>[0]) =>
    actor.permissions.has(permission)
  return {
    ok: true,
    responses: await listResponses(useDb(event), form.id, actor.id),
    can: {
      move: has('submissions.move'),
      decide: has('submissions.decide'),
      export: has('submissions.export'),
      delete: has('submissions.delete'),
      handOver: has('safeguarding.hand_over'),
    },
  }
})
