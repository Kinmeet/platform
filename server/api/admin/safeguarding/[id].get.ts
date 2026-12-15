import { createError, defineEventHandler, getRouterParam } from 'h3'
import { leadView } from '../../../safeguarding/view'

/** Item ids: a response's UUID for older items, `hi_` and base64url since #117. Nothing else. */
const ITEM_ID = /^[A-Za-z0-9_-]{1,64}$/

/**
 * One handed-over item, decrypted for the lead to read (#93). The audit entry is written before
 * anything is returned. An item that isn't there answers 404 and writes none. One that can't be
 * decrypted (a key missing after a rotation) answers 503, writes no entry, so it stays "not yet
 * opened", and logs a code with the item id only. A failed audit write also answers 503 and
 * shows nothing.
 */
export default defineEventHandler(async (event) => {
  const { actor, store } = await leadView(event)
  const id = getRouterParam(event, 'id') ?? ''
  if (!ITEM_ID.test(id))
    throw createError({ statusCode: 404, data: { ok: false, error: 'not_found' } })
  let item
  try {
    item = await store.open(id, actor.id)
  } catch (error) {
    const audit = error instanceof Error && error.message === 'safeguarding_audit_failed'
    console.error(
      JSON.stringify({
        code: audit ? 'safeguarding_audit_failed' : 'safeguarding_open_failed',
        item: id,
      }),
    )
    throw createError({ statusCode: 503, data: { ok: false, error: 'unavailable' } })
  }
  if (!item) throw createError({ statusCode: 404, data: { ok: false, error: 'not_found' } })
  return { ok: true, item }
})
