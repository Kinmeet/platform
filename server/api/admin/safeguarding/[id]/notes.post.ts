import { createError, defineEventHandler, getRouterParam } from 'h3'
import { z } from 'zod'
import { NOTE_MAX } from '../../../../../shared/safeguarding/casework'
import { ITEM_ID, leadView } from '../../../../safeguarding/view'
import { checkedBody } from '../../../../utils/admin/people'

const body = z.object({ text: z.string().trim().min(1).max(NOTE_MAX) }).strict()

/**
 * Adds one of the lead's notes to an item (design D, 16 December 2026). Sealed with the
 * safeguarding key, with who wrote it inside, and audited in the same batch. Notes are never
 * changed or deleted. The lead and deputy only, with a fresh passkey check. The text is never
 * logged.
 */
export default defineEventHandler(async (event) => {
  const { actor, store } = await leadView(event)
  const id = getRouterParam(event, 'id') ?? ''
  if (!ITEM_ID.test(id))
    throw createError({ statusCode: 404, data: { ok: false, error: 'not_found' } })
  const { text } = await checkedBody(event, body)
  let note
  try {
    note = await store.addNote(id, text, { id: actor.id, name: actor.name })
  } catch {
    console.error(JSON.stringify({ code: 'safeguarding_note_failed', item: id }))
    throw createError({ statusCode: 503, data: { ok: false, error: 'unavailable' } })
  }
  if (!note) throw createError({ statusCode: 404, data: { ok: false, error: 'not_found' } })
  return { ok: true, note }
})
