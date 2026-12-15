import { createError, defineEventHandler, getRouterParam } from 'h3'
import { leadView } from '../../../safeguarding/view'

/**
 * One handed-over item, decrypted for the lead to read (#93). The audit entry is written first;
 * an item that isn't there answers 404 and writes none. A record that can't be decrypted (a key
 * missing after a rotation) answers 503 with a code-only log, never part of the record.
 */
export default defineEventHandler(async (event) => {
  const { actor, store } = await leadView(event)
  const id = getRouterParam(event, 'id') ?? ''
  let item
  try {
    item = await store.open(id, actor.id)
  } catch {
    console.error(JSON.stringify({ code: 'safeguarding_open_failed' }))
    throw createError({ statusCode: 503, data: { ok: false, error: 'unavailable' } })
  }
  if (!item) throw createError({ statusCode: 404, data: { ok: false, error: 'not_found' } })
  return { ok: true, item }
})
