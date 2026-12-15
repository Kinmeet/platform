import type { D1Database } from '@cloudflare/workers-types'
import type { H3Event } from 'h3'
import { blindIndex, normaliseAddress } from '../crypto/blind-index'
import {
  dataKeyringFromEnv,
  isSealed,
  needsResealing,
  open,
  seal,
  type DataKeyring,
  type Place,
} from '../crypto/envelope'

/**
 * Where the forms keep personal data in the standard tier (plan 22, ADR-0015, #224), and the keys
 * to reach it. Every answer is sealed whatever its question's data class; so are the reply address
 * (with a blind index for rights requests), a move's reason, and a review's comment and the
 * reviewer's name. Ids, times, stages and deletion dates stay in clear.
 *
 * A value stored before migration 0014 is still in clear until the daily job seals it
 * (`resealForms`), so reading accepts both. Nothing new is ever written in clear.
 */

/** The database with the keys for its sealed columns. */
export interface SealedDb {
  db: D1Database
  keys: DataKeyring
  indexKey: string
}

/** The database and keys from a request's bindings, or `null` when either key is not set up. */
export async function sealedDbFromEnv(env: unknown, db: D1Database): Promise<SealedDb | null> {
  const keys = await dataKeyringFromEnv(env)
  const indexKey = (env as { BLIND_INDEX_KEY?: string } | undefined)?.BLIND_INDEX_KEY
  if (!keys || !indexKey || indexKey.length < 32) return null
  return { db, keys, indexKey }
}

/** As `sealedDbFromEnv`, for a request. */
export function sealedDbFromEvent(event: H3Event, db: D1Database): Promise<SealedDb | null> {
  return sealedDbFromEnv((event.context as { cloudflare?: { env?: unknown } }).cloudflare?.env, db)
}

export const answerPlace = (responseId: string, fieldId: string): Place => ({
  table: 'forms_answers',
  id: responseId,
  column: `value:${fieldId}`,
})
export const addressPlace = (responseId: string): Place => ({
  table: 'forms_responses',
  id: responseId,
  column: 'address',
})
export const reasonPlace = (moveId: string): Place => ({
  table: 'forms_moves',
  id: moveId,
  column: 'reason',
})
/** A review is upserted on its round and reviewer, so that pair names it, not the row id. */
export const reviewPlace = (
  roundId: string,
  reviewer: string,
  column: 'comment' | 'reviewer_name',
): Place => ({ table: 'forms_reviews', id: `${roundId}:${reviewer}`, column })

/** Opens a stored value, or returns it as it is if it was stored in clear before 0014. */
export function openStored(keys: DataKeyring, place: Place, stored: string): Promise<string> {
  return isSealed(stored) ? open(keys, place, stored) : Promise.resolve(stored)
}

export async function openStoredOptional(
  keys: DataKeyring,
  place: Place,
  stored: string | null,
): Promise<string | null> {
  return stored === null ? null : openStored(keys, place, stored)
}

/** The blind index of a reply address, matched however it was typed. */
export function addressIndex(sdb: SealedDb, address: string): Promise<string> {
  return blindIndex(sdb.indexKey, 'respondent_address', normaliseAddress(address))
}

/** A value in clear or sealed with an older key: what the daily job seals again. */
const stale = (keys: DataKeyring, stored: string | null) =>
  stored !== null && needsResealing(keys, stored)

/** The most rows of each kind the daily job seals in one run, so a run stays short. */
export const RESEAL_BATCH = 500

export interface ResealCounts {
  answers: number
  addresses: number
  reasons: number
  reviews: number
}

/**
 * Seals what migration 0014 left in clear, and what an older key sealed during a rotation, with
 * the current key. Each row is written only if it still holds what was read, so a change made
 * meanwhile is never overwritten. Runs from the daily job; returns counts only.
 */
export async function resealForms(sdb: SealedDb): Promise<ResealCounts> {
  const { db, keys } = sdb
  // Rows already sealed with the current key are skipped in SQL; the rest are checked here.
  const current = `e1.v${keys.current.version}.*`
  const counts: ResealCounts = { answers: 0, addresses: 0, reasons: 0, reviews: 0 }

  const answers = await db
    .prepare(
      `SELECT response_id, field_id, value FROM forms_answers WHERE value NOT GLOB ? LIMIT ?`,
    )
    .bind(current, RESEAL_BATCH)
    .all<{ response_id: string; field_id: string; value: string }>()
  for (const a of answers.results) {
    if (!stale(keys, a.value)) continue
    const place = answerPlace(a.response_id, a.field_id)
    const sealed = await seal(keys, place, await openStored(keys, place, a.value))
    const { meta } = await db
      .prepare(
        `UPDATE forms_answers SET value = ? WHERE response_id = ? AND field_id = ? AND value = ?`,
      )
      .bind(sealed, a.response_id, a.field_id, a.value)
      .run()
    counts.answers += meta.changes ?? 0
  }

  const addresses = await db
    .prepare(
      `SELECT id, address, address_ciphertext FROM forms_responses
       WHERE address IS NOT NULL OR (address_ciphertext IS NOT NULL AND address_ciphertext NOT GLOB ?)
       LIMIT ?`,
    )
    .bind(current, RESEAL_BATCH)
    .all<{ id: string; address: string | null; address_ciphertext: string | null }>()
  for (const r of addresses.results) {
    const place = addressPlace(r.id)
    const plain = r.address ?? (await openStored(keys, place, r.address_ciphertext!))
    const { meta } = await db
      .prepare(
        `UPDATE forms_responses SET address = NULL, address_ciphertext = ?, address_index = ?
         WHERE id = ? AND address IS ? AND address_ciphertext IS ?`,
      )
      .bind(
        await seal(keys, place, plain),
        await addressIndex(sdb, plain),
        r.id,
        r.address,
        r.address_ciphertext,
      )
      .run()
    counts.addresses += meta.changes ?? 0
  }

  const reasons = await db
    .prepare(
      `SELECT id, reason FROM forms_moves WHERE reason IS NOT NULL AND reason NOT GLOB ? LIMIT ?`,
    )
    .bind(current, RESEAL_BATCH)
    .all<{ id: string; reason: string }>()
  for (const m of reasons.results) {
    if (!stale(keys, m.reason)) continue
    const place = reasonPlace(m.id)
    const { meta } = await db
      .prepare(`UPDATE forms_moves SET reason = ? WHERE id = ? AND reason = ?`)
      .bind(await seal(keys, place, await openStored(keys, place, m.reason)), m.id, m.reason)
      .run()
    counts.reasons += meta.changes ?? 0
  }

  const reviews = await db
    .prepare(
      `SELECT id, round_id, reviewer, reviewer_name, comment FROM forms_reviews
       WHERE reviewer_name NOT GLOB ? OR (comment IS NOT NULL AND comment NOT GLOB ?) LIMIT ?`,
    )
    .bind(current, current, RESEAL_BATCH)
    .all<{
      id: string
      round_id: string
      reviewer: string
      reviewer_name: string
      comment: string | null
    }>()
  for (const r of reviews.results) {
    const namePlace = reviewPlace(r.round_id, r.reviewer, 'reviewer_name')
    const commentPlace = reviewPlace(r.round_id, r.reviewer, 'comment')
    const name = stale(keys, r.reviewer_name)
      ? await seal(keys, namePlace, await openStored(keys, namePlace, r.reviewer_name))
      : r.reviewer_name
    const comment =
      r.comment !== null && stale(keys, r.comment)
        ? await seal(keys, commentPlace, await openStored(keys, commentPlace, r.comment))
        : r.comment
    const { meta } = await db
      .prepare(
        `UPDATE forms_reviews SET reviewer_name = ?, comment = ?
         WHERE id = ? AND reviewer_name = ? AND comment IS ?`,
      )
      .bind(name, comment, r.id, r.reviewer_name, r.comment)
      .run()
    counts.reviews += meta.changes ?? 0
  }
  return counts
}

