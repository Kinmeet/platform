import { createError, defineEventHandler, getRouterParam } from 'h3'
import { z } from 'zod'
import { CASE_STATUSES } from '../../../../../shared/safeguarding/casework'
import { ITEM_ID, leadView } from '../../../../safeguarding/view'
import { checkedBody } from '../../../../utils/admin/people'

const body = z.object({ status: z.enum(CASE_STATUSES) }).strict()

/**
 * Sets where an item is up to (design D, 16 December 2026): new, being handled or closed. The lead
 * and deputy only, with a fresh passkey check, like reading. Audited in the same batch. The status
 * is held in clear so the board's numbers can be counted; it says nothing about anyone.
 */
export default defineEventHandler(async (event) => {
  const { actor, store } = await leadView(event)
  const id = getRouterParam(event, 'id') ?? ''
  if (!ITEM_ID.test(id))
    throw createError({ statusCode: 404, data: { ok: false, error: 'not_found' } })
  const { status } = await checkedBody(event, body)
  let found: boolean
  try {
    found = await store.setStatus(id, status, actor.id)
  } catch {
    console.error(JSON.stringify({ code: 'safeguarding_set_status_failed', item: id }))
    throw createError({ statusCode: 503, data: { ok: false, error: 'unavailable' } })
  }
  if (!found) throw createError({ statusCode: 404, data: { ok: false, error: 'not_found' } })
  return { ok: true, status }
})
