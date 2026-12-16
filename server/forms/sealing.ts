import type { D1Database } from '@cloudflare/workers-types'
import type { H3Event } from 'h3'
import { blindIndex, blindIndexKeyUsable, normaliseAddress } from '../crypto/blind-index'
import {
  dataKeyringFromEnv,
  open,
  rotate,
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
 * A value stored before migration 0016 is still in clear until the daily job seals it
 * (`resealForms`). The migration marks each one with `p0.` in front, so reading tells the two
 * apart by that mark, never by guessing from the shape of the text: anything not marked must open
 * as sealed, or reading fails. Nothing new is ever written in clear.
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
  if (!keys || !blindIndexKeyUsable(indexKey)) return null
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

/** A message's text in `mail_messages` (#396). */
export const mailPlace = (messageId: string): Place => ({
  table: 'mail_messages',
  id: messageId,
  column: 'body',
})

/** What migration 0016 puts in front of a value it leaves in clear. */
export const CLEAR_MARK = 'p0.'

/** Opens a stored value: sealed, or marked as left in clear by migration 0016. */
export function openStored(keys: DataKeyring, place: Place, stored: string): Promise<string> {
  return stored.startsWith(CLEAR_MARK)
    ? Promise.resolve(stored.slice(CLEAR_MARK.length))
    : open(keys, place, stored)
}

/**
 * A stored value sealed with the current key: a value marked as in clear is sealed, a sealed one
 * is rotated (and must open). Returns the same text when there is nothing to do.
 */
export function resealStored(keys: DataKeyring, place: Place, stored: string): Promise<string> {
  return stored.startsWith(CLEAR_MARK)
    ? seal(keys, place, stored.slice(CLEAR_MARK.length))
    : rotate(keys, place, stored)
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

/** The most rows of each kind the daily job seals in one run, so a run stays short. */
export const RESEAL_BATCH = 500

export interface ResealCounts {
  answers: number
  addresses: number
  reasons: number
  reviews: number
  /** Mail kept about a response (#396). */
  mail: number
  /** Values that would not open, so were left as they are: the job then reports a failure. */
  failed: number
}

/**
 * Runs one row's re-sealing. A value that will not open is counted and left, never guessed at. Any
 * other error, such as a failed write, stops the run, so it is reported as `reseal_failed` and not
 * mistaken for a bad value (Nadia, #269).
 */
async function each<T>(rows: T[], counts: ResealCounts, work: (row: T) => Promise<number>) {
  let done = 0
  for (const row of rows) {
    try {
      done += await work(row)
    } catch (failure) {
      if (!isUnopenable(failure)) throw failure
      counts.failed += 1
    }
  }
  return done
}

/** The envelope module's errors for a value it cannot open with the keys it has. */
const UNOPENABLE = new Set(['envelope_open_failed', 'envelope_not_sealed', 'envelope_key_unknown'])
const isUnopenable = (failure: unknown) =>
  failure instanceof Error && UNOPENABLE.has(failure.message)

/**
 * Seals what migration 0016 left in clear, and what an older key sealed during a rotation, with
 * the current key. Each row is written only if it still holds what was read, so a change made
 * meanwhile is never overwritten. A value that will not open is left as it is and counted in
 * `failed`, so one bad row never stops the rest; each kind is picked in a random order, so rows
 * that never open can't fill every batch and hold the others back (Nadia, #269). Runs from the
 * daily job; returns counts only.
 */
export async function resealForms(sdb: SealedDb): Promise<ResealCounts> {
  const { db, keys } = sdb
  // Rows already sealed with the current key are skipped in SQL; the rest are checked here.
  const current = `e1.v${keys.current.version}.*`
  const counts: ResealCounts = {
    answers: 0,
    addresses: 0,
    reasons: 0,
    reviews: 0,
    mail: 0,
    failed: 0,
  }

  const answers = await db
    .prepare(
      `SELECT response_id, field_id, value FROM forms_answers WHERE value NOT GLOB ? ORDER BY random() LIMIT ?`,
    )
    .bind(current, RESEAL_BATCH)
    .all<{ response_id: string; field_id: string; value: string }>()
  counts.answers = await each(answers.results, counts, async (a) => {
    const sealed = await resealStored(keys, answerPlace(a.response_id, a.field_id), a.value)
    if (sealed === a.value) return 0
    const { meta } = await db
      .prepare(
        `UPDATE forms_answers SET value = ? WHERE response_id = ? AND field_id = ? AND value = ?`,
      )
      .bind(sealed, a.response_id, a.field_id, a.value)
      .run()
    return meta.changes ?? 0
  })

  const addresses = await db
    .prepare(
      `SELECT id, address, address_ciphertext FROM forms_responses
       WHERE address IS NOT NULL OR (address_ciphertext IS NOT NULL AND address_ciphertext NOT GLOB ?)
       ORDER BY random() LIMIT ?`,
    )
    .bind(current, RESEAL_BATCH)
    .all<{ id: string; address: string | null; address_ciphertext: string | null }>()
  counts.addresses = await each(addresses.results, counts, async (r) => {
    const place = addressPlace(r.id)
    // The old column is in clear; otherwise the address was sealed with an older key.
    const plain = r.address ?? (await open(keys, place, r.address_ciphertext!))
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
    return meta.changes ?? 0
  })

  const reasons = await db
    .prepare(
      `SELECT id, reason FROM forms_moves WHERE reason IS NOT NULL AND reason NOT GLOB ? ORDER BY random() LIMIT ?`,
    )
    .bind(current, RESEAL_BATCH)
    .all<{ id: string; reason: string }>()
  counts.reasons = await each(reasons.results, counts, async (m) => {
    const sealed = await resealStored(keys, reasonPlace(m.id), m.reason)
    if (sealed === m.reason) return 0
    const { meta } = await db
      .prepare(`UPDATE forms_moves SET reason = ? WHERE id = ? AND reason = ?`)
      .bind(sealed, m.id, m.reason)
      .run()
    return meta.changes ?? 0
  })

  const reviews = await db
    .prepare(
      `SELECT id, round_id, reviewer, reviewer_name, comment FROM forms_reviews
       WHERE reviewer_name NOT GLOB ? OR (comment IS NOT NULL AND comment NOT GLOB ?)
       ORDER BY random() LIMIT ?`,
    )
    .bind(current, current, RESEAL_BATCH)
    .all<{
      id: string
      round_id: string
      reviewer: string
      reviewer_name: string
      comment: string | null
    }>()
  counts.reviews = await each(reviews.results, counts, async (r) => {
    const namePlace = reviewPlace(r.round_id, r.reviewer, 'reviewer_name')
    const commentPlace = reviewPlace(r.round_id, r.reviewer, 'comment')
    const name = await resealStored(keys, namePlace, r.reviewer_name)
    const comment = r.comment === null ? null : await resealStored(keys, commentPlace, r.comment)
    if (name === r.reviewer_name && comment === r.comment) return 0
    const { meta } = await db
      .prepare(
        `UPDATE forms_reviews SET reviewer_name = ?, comment = ?
         WHERE id = ? AND reviewer_name = ? AND comment IS ?`,
      )
      .bind(name, comment, r.id, r.reviewer_name, r.comment)
      .run()
    return meta.changes ?? 0
  })

  // Mail text is never stored in clear, so only a rotation re-seals it (#396).
  const mail = await db
    .prepare(`SELECT id, body FROM mail_messages WHERE body NOT GLOB ? ORDER BY random() LIMIT ?`)
    .bind(current, RESEAL_BATCH)
    .all<{ id: string; body: string }>()
  counts.mail = await each(mail.results, counts, async (m) => {
    const sealed = await resealStored(keys, mailPlace(m.id), m.body)
    if (sealed === m.body) return 0
    const { meta } = await db
      .prepare(`UPDATE mail_messages SET body = ? WHERE id = ? AND body = ?`)
      .bind(sealed, m.id, m.body)
      .run()
    return meta.changes ?? 0
  })
  return counts
}
