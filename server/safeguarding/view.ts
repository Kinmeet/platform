import type { D1Database } from '@cloudflare/workers-types'
import type { H3Event } from 'h3'
import { createError, getRequestHeader, setResponseHeader } from 'h3'
import { requirePermission, type Actor } from '../utils/auth/actor'
import {
  boardNumbers,
  quarterOf,
  storeFromEnv,
  unopenedCount,
  type BoardNumbers,
  type SafeguardingStore,
} from './store'

/**
 * The acting safeguarding lead's view (#93, plan 09.4, SG6): the list of handed-over items and
 * one item opened. Only `safeguarding.read` reaches it, which the lead and deputy alone hold, and
 * always with a passkey check in the last five minutes (`safeguarding.read` is a fresh
 * permission). Reading one item is audited before anything is decrypted (`store.open`). The
 * lead's casework (design D) may set an item's status and add sealed notes, each audited; the same
 * permission gates those writes, because only the lead and deputy work on items. There is no
 * search, export, editing of what was passed on, or delete, and nothing is cached.
 */

/** Item ids: a response's UUID for older items, `hi_` and base64url since #117. Nothing else. */
export const ITEM_ID = /^[A-Za-z0-9_-]{1,64}$/

interface ViewEnv {
  DB?: D1Database
}

const envOf = (event: H3Event) =>
  (event.context as { cloudflare?: { env?: ViewEnv & object } }).cloudflare?.env

/**
 * The lead, and the store, for a safeguarding route. Refuses anyone else with a 403 before the
 * store is touched; fails closed with a 503 when the database or a usable key is missing.
 */
export async function leadView(
  event: H3Event,
): Promise<{ actor: Actor; store: SafeguardingStore; db: D1Database }> {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const actor = requirePermission(event, 'safeguarding.read')
  // Only the page itself may ask. A link from another site would otherwise open an item in the
  // lead's name within five minutes of their passkey check (SRV-08, Nadia on #244). Browsers
  // send this header; a request without it is not a cross-site navigation.
  const site = getRequestHeader(event, 'Sec-Fetch-Site')
  if (site !== undefined && site !== 'same-origin') {
    throw createError({ statusCode: 403, data: { ok: false, error: 'forbidden' } })
  }
  const env = envOf(event)
  const store = await storeFromEnv(env)
  if (!store || !env?.DB) {
    console.error(JSON.stringify({ code: 'safeguarding_store_unavailable' }))
    throw createError({ statusCode: 503, data: { ok: false, error: 'unavailable' } })
  }
  return { actor, store, db: env.DB }
}

/**
 * How many items wait unopened, for someone who holds `safeguarding.read`; `null` for anyone else,
 * and `'unknown'` for a holder when the count can't be read, so their page can say it couldn't
 * check rather than hide the link (Ezra, #244). A count only, so it needs no passkey check and no
 * key: the lead learns that something is waiting even before confirming (SRV-05).
 */
export async function unopenedFor(
  event: H3Event,
  actor: Actor,
): Promise<number | 'unknown' | null> {
  if (!actor.permissions.has('safeguarding.read')) return null
  const db = envOf(event)?.DB
  if (!db) return 'unknown'
  try {
    return await unopenedCount(db)
  } catch {
    console.error(JSON.stringify({ code: 'safeguarding_count_failed' }))
    return 'unknown'
  }
}

/**
 * The board's numbers for the quarter `now` falls in (SG6): counts only, for the lead's list. Takes
 * the database `leadView` gave, so it is only ever read after the lead's checks.
 */
export function boardNumbersNow(db: D1Database, now: number): Promise<BoardNumbers> {
  const { from, to } = quarterOf(now)
  return boardNumbers(db, from, to)
}
