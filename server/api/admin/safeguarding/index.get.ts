import { defineEventHandler } from 'h3'
import { leadView } from '../../../safeguarding/view'

/**
 * The handed-over items, newest first (#93): ids, hand-over times and whether each has been
 * opened. Nothing from inside an item. The lead and deputy only, with a fresh passkey check.
 */
export default defineEventHandler(async (event) => {
  const { store } = await leadView(event)
  return { ok: true, items: await store.list() }
})
