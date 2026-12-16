import { defineEventHandler, getQuery } from 'h3'
import { readableForm } from '../../../../../forms/access'
import { listResponses } from '../../../../../forms/responses'
import { useDb } from '../../../../../utils/db/env'

/**
 * A form's responses, newest first, a page at a time: ids, numbers, stages and dates only (#173),
 * with how many sit at each stage (#387). `before` is the `next` cursor of the page before; the
 * last page has `next: null` (#226). `stage` narrows the list to one stage. Audited. `can`
 * tells the screen which actions to offer the reader; every action's route checks again (#254).
 */
export default defineEventHandler(async (event) => {
  const { actor, form } = await readableForm(event, 'submissions.read')
  const has = (permission: Parameters<typeof actor.permissions.has>[0]) =>
    actor.permissions.has(permission)
  const { before, stage } = getQuery(event)
  const page = await listResponses(useDb(event), form.id, actor.id, undefined, { before, stage })
  return {
    ok: true,
    ...page,
    can: {
      move: has('submissions.move'),
      decide: has('submissions.decide'),
      export: has('submissions.export'),
      delete: has('submissions.delete'),
      handOver: has('safeguarding.hand_over'),
    },
  }
})
