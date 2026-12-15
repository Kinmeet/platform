import type { D1Database } from '@cloudflare/workers-types'
import type { H3Event } from 'h3'
import { auditLogDeleteAfter, nowSeconds } from '../utils/retention'
import { storeFromEnv, type HandoverStore } from './store'

/**
 * "Pass to safeguarding" (#36, SG6, SG-03 section 4).
 *
 * Moves a response out of the general lists and into the encrypted interim
 * safeguarding store (./store.ts), in one audited step. Items handed over
 * from the ADR-0010 say hello and application lists stay in the store as
 * they were, and still open in the acting lead's view (#93). It is given
 * only the store's insert and read-back, and uses the read-back only to
 * check the copy, never to return it, so the admin role can never read from
 * the store.
 *
 * Insert, then verify, then delete (Nadia's condition 5 on #95):
 * 1. encrypt the row into the store (doing nothing if the copy already
 *    exists),
 * 2. read the copy back, decrypt it and check it matches,
 * 3. delete the response, its answers and moves, and write the audit entry,
 *    in one batch. The audit entry names the item, not the form it came
 *    from, so the log does not say in clear which form a concern was raised
 *    through (Ezra, #95).
 * A failure part-way leaves the row in the main database, visible and
 * retryable, and never in neither. A retry finds the copy from step 1 and
 * carries on.
 */

export type HandoverResult = 'handed_over' | 'not_found' | 'unavailable'

interface HandoverEnv {
  DB?: D1Database
}

/**
 * Hands one response over. `content` is built by the caller from the response it has just read
 * (server/forms/responses.ts, `handoverContent`); deleting the response removes its answers and
 * moves with it.
 */
export async function handOverResponse(
  main: D1Database,
  store: HandoverStore,
  item: { id: string; content: string; receivedAt: number },
  actor: string,
  now = nowSeconds(),
): Promise<'handed_over' | 'not_found'> {
  // Nothing goes into the store, which never deletes, for a response that is not here.
  const there = await main
    .prepare('SELECT 1 FROM forms_responses WHERE id = ?')
    .bind(item.id)
    .first()
  if (!there) return 'not_found'
  await store.insert({
    id: item.id,
    sourceForm: 'form',
    content: item.content,
    receivedAt: item.receivedAt,
    handedOverAt: now,
  })
  const copy = await store.readBack(item.id)
  if (
    copy === null ||
    copy.sourceForm !== 'form' ||
    copy.content !== item.content ||
    copy.receivedAt !== item.receivedAt
  ) {
    throw new Error('handover_copy_mismatch')
  }
  const [, , , , removed] = await main.batch([
    // Answers, moves and reviews first: D1 counts what a cascade removes in `changes`. Reviewers'
    // comments are already in `item.content` (`handoverContent`), so the rows can go.
    main.prepare('DELETE FROM forms_answers WHERE response_id = ?').bind(item.id),
    main.prepare('DELETE FROM forms_moves WHERE response_id = ?').bind(item.id),
    main.prepare('DELETE FROM forms_reviews WHERE response_id = ?').bind(item.id),
    main.prepare('DELETE FROM forms_review_rounds WHERE response_id = ?').bind(item.id),
    main.prepare('DELETE FROM forms_responses WHERE id = ?').bind(item.id),
    main
      .prepare(
        `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
         SELECT ?, ?, ?, 'pass_to_safeguarding', 'safeguarding_items', ?, ?
         WHERE NOT EXISTS (SELECT 1 FROM forms_responses WHERE id = ?)
           AND NOT EXISTS (
             SELECT 1 FROM audit_log WHERE action = 'pass_to_safeguarding' AND target_id = ?
           )`,
      )
      .bind(crypto.randomUUID(), now, actor, item.id, auditLogDeleteAfter(now), item.id, item.id),
  ])
  return (removed?.meta.changes ?? 0) === 1 ? 'handed_over' : 'not_found'
}

/**
 * The hand-over for an admin route. Fails closed: with the database or the key missing, or any
 * step failing, nothing moves and the reply is `unavailable`. Logs a code only, never anything
 * from the response.
 */
export async function handOverResponseFromEvent(
  event: H3Event,
  item: { id: string; content: string; receivedAt: number },
  actor: string,
): Promise<HandoverResult> {
  const env = (event.context as { cloudflare?: { env?: HandoverEnv } }).cloudflare?.env
  const store = await storeFromEnv(env)
  if (!env?.DB || !store) {
    console.error(JSON.stringify({ code: 'safeguarding_store_unavailable' }))
    return 'unavailable'
  }
  try {
    return await handOverResponse(env.DB, store, item, actor)
  } catch {
    console.error(JSON.stringify({ code: 'safeguarding_handover_failed' }))
    return 'unavailable'
  }
}

/**
 * Passes one reviewer comment to safeguarding on its own (SG6, Ezra on #196), on any form: a
 * reviewer may write something the lead needs to see about a response that has no free text of its
 * own. The same three steps as a response: encrypt the comment into the store under a new id of
 * its own, read it back and check it, then blank the comment here and write the audit entry in one
 * batch. The review keeps its vote or marks, so the result still counts it.
 */
export async function handOverReviewComment(
  main: D1Database,
  store: HandoverStore,
  item: { id: string; content: string; receivedAt: number; comment: string },
  actor: string,
  now = nowSeconds(),
  // Each hand-over is its own item, as a reviewer may write a new comment on the same review once
  // one has been passed on (Ezra, #196). The audit entry names the item, not the review.
  itemId: string = crypto.randomUUID(),
): Promise<'handed_over' | 'not_found'> {
  const there = await main
    .prepare('SELECT 1 FROM forms_reviews WHERE id = ? AND comment IS NOT NULL')
    .bind(item.id)
    .first()
  if (!there) return 'not_found'
  await store.insert({
    id: itemId,
    sourceForm: 'form',
    content: item.content,
    receivedAt: item.receivedAt,
    handedOverAt: now,
  })
  const copy = await store.readBack(itemId)
  if (
    copy === null ||
    copy.sourceForm !== 'form' ||
    copy.content !== item.content ||
    copy.receivedAt !== item.receivedAt
  ) {
    throw new Error('handover_copy_mismatch')
  }
  const [blanked] = await main.batch([
    main
      // Only the comment that was copied: a new one written meanwhile stays, to be passed on itself.
      .prepare('UPDATE forms_reviews SET comment = NULL WHERE id = ? AND comment = ?')
      .bind(item.id, item.comment),
    main
      .prepare(
        `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
         SELECT ?, ?, ?, 'pass_to_safeguarding', 'safeguarding_items', ?, ?
         WHERE EXISTS (SELECT 1 FROM forms_reviews WHERE id = ? AND comment IS NULL)
           AND NOT EXISTS (
             SELECT 1 FROM audit_log WHERE action = 'pass_to_safeguarding' AND target_id = ?
           )`,
      )
      .bind(crypto.randomUUID(), now, actor, itemId, auditLogDeleteAfter(now), item.id, itemId),
  ])
  return (blanked?.meta.changes ?? 0) === 1 ? 'handed_over' : 'not_found'
}

/** The comment hand-over for an admin route. Fails closed, as the response's does. */
export async function handOverReviewCommentFromEvent(
  event: H3Event,
  item: { id: string; content: string; receivedAt: number; comment: string },
  actor: string,
): Promise<HandoverResult> {
  const env = (event.context as { cloudflare?: { env?: HandoverEnv } }).cloudflare?.env
  const store = await storeFromEnv(env)
  if (!env?.DB || !store) {
    console.error(JSON.stringify({ code: 'safeguarding_store_unavailable' }))
    return 'unavailable'
  }
  try {
    return await handOverReviewComment(env.DB, store, item, actor)
  } catch {
    console.error(JSON.stringify({ code: 'safeguarding_handover_failed' }))
    return 'unavailable'
  }
}
