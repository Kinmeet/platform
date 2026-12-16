import { defineEventHandler } from 'h3'
import { boardNumbersNow, leadView } from '../../../safeguarding/view'
import { nowSeconds } from '../../../utils/retention'

/**
 * The handed-over items, newest first (#93): ids, hand-over times and whether each has been
 * opened, where each is up to and when it last had a note. Nothing from inside an item. With
 * them, the board's numbers for this quarter (SG6): counts only. The lead and deputy only, with a
 * fresh passkey check.
 */
export default defineEventHandler(async (event) => {
  const { store, db } = await leadView(event)
  const [items, numbers] = await Promise.all([store.list(), boardNumbersNow(db, nowSeconds())])
  return { ok: true, items, numbers }
})
