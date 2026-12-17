import type { D1Database } from '@cloudflare/workers-types'
import type { H3Event } from 'h3'
import type { DataKeyring } from '../crypto/envelope'
import { openStored, reviewPlace } from '../forms/sealing'
import { nowSeconds, safeguardingAuditDeleteAfter } from '../utils/retention'
import { storeFromEnv, type HandoverStore } from './store'

/**
 * "Pass to safeguarding" (#36, SG6, SG-03 section 4).
 *
 * Moves a response out of the general lists and into the encrypted interim
 * safeguarding store (./store.ts), in one audited step. Items handed over
 * from the ADR-0010 say hello and application lists stay in the store as
 * they were, and open in the acting lead's view (./view.ts, #93). It is
 * given only the store's insert and read-back, and uses the read-back only
 * to check the copy, never to return it, so the admin role can never read
 * from the store.
 *
 * The item's id is an HMAC of the response's id (#117, SRV-04), so the audit entries for the item
 * can't be matched to the response's own entries (views, moves, replies) without the key. Who
 * passed it on is sealed inside the item, for the lead, not written in clear.
 *
 * Insert, then verify, then delete (Nadia's condition 5 on #95):
 * 1. encrypt the row into the store (doing nothing if the copy already
 *    exists),
 * 2. read the copy back, decrypt it and check it matches,
 * 3. write the audit entry and delete the response, its answers and moves,
 *    in one batch. The audit entry names the item, not the form it came
 *    from, so the log does not say in clear which form a concern was raised
 *    through (Ezra, #95).
 * A failure part-way leaves the row in the main database, visible and
 * retryable, and never in neither. A retry finds the copy from step 1 and
 * carries on. The audit entry is written once, guarded on the response
 * still being there.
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
  actor: { id: string; name: string },
  now = nowSeconds(),
): Promise<'handed_over' | 'not_found'> {
  // Nothing goes into the store, which never deletes, for a response that is not here.
  const there = await main
    .prepare('SELECT 1 FROM forms_responses WHERE id = ?')
    .bind(item.id)
    .first()
  if (!there) return 'not_found'
  // A retry while a rotation is under way finds the copy it already made under the previous key
  // too. Once the previous key is removed, ids under it can't be worked out any more, so the
  // rotation must first finish any hand-over left part-way (`finishInterruptedHandovers`).
  const candidates = await store.idsFor(`forms_responses:${item.id}`)
  // `idsFor` always returns the current key's id first, so there is at least one.
  let itemId = candidates[0]!
  let copy = null
  for (const candidate of candidates) {
    copy = await store.readBack(candidate)
    if (copy) {
      itemId = candidate
      break
    }
  }
  if (!copy) {
    await store.insert({
      id: itemId,
      sourceForm: 'form',
      content: item.content,
      receivedAt: item.receivedAt,
      handedOverAt: now,
      handedOverBy: { id: actor.id, name: actor.name },
    })
    copy = await store.readBack(itemId)
  }
  if (
    copy === null ||
    copy.sourceForm !== 'form' ||
    copy.content !== item.content ||
    copy.receivedAt !== item.receivedAt
  ) {
    throw new Error('handover_copy_mismatch')
  }
  return (await removeHandedOver(main, item.id, itemId, actor.id, now))
    ? 'handed_over'
    : 'not_found'
}

/**
 * Deletes the response, its answers, moves, reviews and mail, and writes the audit entry, in one batch. The
 * entry goes first and only while the response is still there, so there is exactly one entry for
 * each real deletion, whatever item id a racing or retried hand-over used (Nadia, #264). Answers,
 * moves, reviews and mail go before the response because D1 counts what a cascade removes in `changes`.
 */
async function removeHandedOver(
  main: D1Database,
  responseId: string,
  itemId: string,
  actorId: string,
  now: number,
): Promise<boolean> {
  const [, , , , , , removed] = await main.batch([
    main
      .prepare(
        `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
         SELECT ?, ?, ?, 'pass_to_safeguarding', 'safeguarding_items', ?, ?
         WHERE EXISTS (SELECT 1 FROM forms_responses WHERE id = ?)`,
      )
      .bind(
        crypto.randomUUID(),
        now,
        actorId,
        itemId,
        safeguardingAuditDeleteAfter(now),
        responseId,
      ),
    main.prepare('DELETE FROM forms_answers WHERE response_id = ?').bind(responseId),
    main.prepare('DELETE FROM forms_moves WHERE response_id = ?').bind(responseId),
    // Reviewers' comments are already in the item's content (`handoverContent`), so the reviews
    // and their rounds can go too (Ezra, #196).
    main.prepare('DELETE FROM forms_reviews WHERE response_id = ?').bind(responseId),
    main.prepare('DELETE FROM forms_review_rounds WHERE response_id = ?').bind(responseId),
    // Our replies and theirs are in the content too (`handoverContent`, Ezra on #411). They go
    // before the response, or the cascade would count them in `changes`.
    main.prepare('DELETE FROM mail_messages WHERE response_id = ?').bind(responseId),
    main.prepare('DELETE FROM forms_responses WHERE id = ?').bind(responseId),
  ])
  return (removed?.meta.changes ?? 0) === 1
}

/**
 * Finishes every hand-over that stored its copy but failed before deleting the response, or before
 * blanking a reviewer's comment (#196). Item ids are derived from the key, so once a rotation
 * removes the previous key a retry can no longer find a copy made under it, and would store a
 * second one that the insert-only table can never drop (Nadia, #264). The key-rotation task
 * (runbook step 6) runs this while both keys are set, and the previous key may only be removed
 * (step 7) once it has. Each finished hand-over is audited as `pass_to_safeguarding` in the name
 * of whoever first started it. `keys` opens the reviewers' sealed comments (ADR-0015), so the
 * task needs DATA_KEY as well. Returns how many it finished.
 */
export async function finishInterruptedHandovers(
  main: D1Database,
  store: Pick<HandoverStore, 'idsFor' | 'readBack'>,
  keys: DataKeyring,
  now = nowSeconds(),
): Promise<number> {
  let finished = 0
  let after = ''
  for (;;) {
    const { results } = await main
      .prepare('SELECT id FROM forms_responses WHERE id > ? ORDER BY id LIMIT 100')
      .bind(after)
      .all<{ id: string }>()
    for (const { id } of results) {
      for (const candidate of await store.idsFor(`forms_responses:${id}`)) {
        const copy = await store.readBack(candidate)
        if (!copy?.handedOverBy) continue
        if (await removeHandedOver(main, id, candidate, copy.handedOverBy.id, now)) finished++
        break
      }
    }
    if (results.length < 100) break
    after = results[results.length - 1]!.id
  }
  // Reviewers' comments still here, each under the id its hand-over would have used.
  after = ''
  for (;;) {
    const { results } = await main
      .prepare(
        `SELECT id, round_id, reviewer, comment FROM forms_reviews
         WHERE comment IS NOT NULL AND id > ? ORDER BY id LIMIT 100`,
      )
      .bind(after)
      .all<{ id: string; round_id: string; reviewer: string; comment: string }>()
    for (const { id, round_id, reviewer, comment: stored } of results) {
      // The comment is sealed here (ADR-0015); the item id and the copy hold its words.
      const comment = await openStored(keys, reviewPlace(round_id, reviewer, 'comment'), stored)
      for (const candidate of await store.idsFor(commentSource(id, comment))) {
        const copy = await store.readBack(candidate)
        if (!copy?.handedOverBy || commentIn(copy.content) !== comment) continue
        if (await blankHandedOver(main, id, stored, candidate, copy.handedOverBy.id, now))
          finished++
        break
      }
    }
    if (results.length < 100) return finished
    after = results[results.length - 1]!.id
  }
}

/**
 * The hand-over for an admin route. Fails closed: with the database or the key missing, or any
 * step failing, nothing moves and the reply is `unavailable`. Logs a code only, never anything
 * from the response.
 */
export async function handOverResponseFromEvent(
  event: H3Event,
  item: { id: string; content: string; receivedAt: number },
  actor: { id: string; name: string },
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
 * own. The same three steps as a response: encrypt the comment into the store, read it back and
 * check it, then write the audit entry and blank the comment here in one batch. The review keeps
 * its vote or marks, so the result still counts it.
 *
 * The item's id is an HMAC of the review and the comment's words (`commentSource`, #117), so a retry
 * of the same hand-over finds the copy it already made, while a different comment written on the
 * same review after one has been passed on becomes an item of its own (Ezra, #196). The time is
 * left out on purpose: saving the review again moves `at` on while keeping the comment, and the
 * retry, or the rotation task, must still find the copy (Nadia, #343). The same words written again
 * after they were passed on find the item that already holds them, so the lead gets them once. The
 * words are only hashed under the key, never stored in clear. A hand-over that stops after the copy
 * leaves the comment here, visible and retryable.
 */
export async function handOverReviewComment(
  main: D1Database,
  store: HandoverStore,
  item: { id: string; content: string; receivedAt: number; comment: string; stored: string },
  actor: { id: string; name: string },
  now = nowSeconds(),
): Promise<'handed_over' | 'not_found'> {
  // Nothing goes into the store, which never deletes, for a comment that is not here any more.
  const there = await main
    .prepare('SELECT 1 FROM forms_reviews WHERE id = ? AND comment = ?')
    .bind(item.id, item.stored)
    .first()
  if (!there) return 'not_found'
  const candidates = await store.idsFor(commentSource(item.id, item.comment))
  let itemId = candidates[0]!
  let copy = null
  for (const candidate of candidates) {
    copy = await store.readBack(candidate)
    if (copy) {
      itemId = candidate
      break
    }
  }
  if (copy) {
    // Made by an earlier try, perhaps before the review was saved again: its time and the
    // reviewer's name may differ, but it must hold these very words.
    if (copy.sourceForm !== 'form' || commentIn(copy.content) !== item.comment)
      throw new Error('handover_copy_mismatch')
  } else {
    await store.insert({
      id: itemId,
      sourceForm: 'form',
      content: item.content,
      receivedAt: item.receivedAt,
      handedOverAt: now,
      handedOverBy: { id: actor.id, name: actor.name },
    })
    copy = await store.readBack(itemId)
    if (
      copy === null ||
      copy.sourceForm !== 'form' ||
      copy.content !== item.content ||
      copy.receivedAt !== item.receivedAt
    ) {
      throw new Error('handover_copy_mismatch')
    }
  }
  return (await blankHandedOver(main, item.id, item.stored, itemId, actor.id, now))
    ? 'handed_over'
    : 'not_found'
}

/** What a comment's item id is worked out from: the review and the words, never the time. */
const commentSource = (reviewId: string, comment: string) => `forms_reviews:${reviewId}:${comment}`

/** The words inside a comment item's content (`reviewCommentContent`), or null. */
function commentIn(content: string): string | null {
  try {
    const comment = (JSON.parse(content) as { review_comment?: { comment?: unknown } })
      .review_comment?.comment
    return typeof comment === 'string' ? comment : null
  } catch {
    return null
  }
}

/**
 * The last step of a comment's hand-over: the audit entry and the blanking, in one batch. The entry
 * goes first, and only while the copied comment is still here, so there is exactly one entry for
 * each comment blanked, as for a response (Nadia, #264). Only the comment that was copied is
 * blanked: a new one written meanwhile stays, to be passed on itself. `stored` is the comment as the
 * table holds it, sealed (ADR-0015) or marked as left in clear by migration 0016.
 */
async function blankHandedOver(
  main: D1Database,
  reviewId: string,
  stored: string,
  itemId: string,
  actorId: string,
  now: number,
): Promise<boolean> {
  const [, blanked] = await main.batch([
    main
      .prepare(
        `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
         SELECT ?, ?, ?, 'pass_to_safeguarding', 'safeguarding_items', ?, ?
         WHERE EXISTS (SELECT 1 FROM forms_reviews WHERE id = ? AND comment = ?)`,
      )
      .bind(
        crypto.randomUUID(),
        now,
        actorId,
        itemId,
        safeguardingAuditDeleteAfter(now),
        reviewId,
        stored,
      ),
    main
      .prepare('UPDATE forms_reviews SET comment = NULL WHERE id = ? AND comment = ?')
      .bind(reviewId, stored),
  ])
  return (blanked?.meta.changes ?? 0) === 1
}

/** The comment hand-over for an admin route. Fails closed, as the response's does. */
export async function handOverReviewCommentFromEvent(
  event: H3Event,
  item: { id: string; content: string; receivedAt: number; comment: string; stored: string },
  actor: { id: string; name: string },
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
