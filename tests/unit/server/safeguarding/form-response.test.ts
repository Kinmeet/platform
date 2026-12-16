import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  handoverContent,
  readResponse,
  reviewCommentContent,
  storeResponse,
} from '../../../../server/forms/responses'
import { reviewCommentsFor } from '../../../../server/forms/reviews'
import { findForm, liveVersion } from '../../../../server/forms/store'
import {
  finishInterruptedHandovers,
  handOverResponse,
  handOverReviewComment,
} from '../../../../server/safeguarding/handover'
import { storeFromEnv } from '../../../../server/safeguarding/store'
import { EDITOR, openForm, trusteeAnswers } from '../../helpers/forms-v2'
import { makeTestKey } from './test-key'
import { sealedDb } from '../../helpers/sealed-db'
import { seal } from '../../../../server/crypto/envelope'
import { reviewPlace } from '../../../../server/forms/sealing'

// "Pass to safeguarding" for an ADR-0011 response (SG6, #173). Made-up test data only.
const NOW = Math.floor(Date.now() / 1000)
let key: string

beforeEach(() => {
  key = makeTestKey()
})

const ACTOR = { id: EDITOR, name: 'Test Editor' }
const store = async () => (await storeFromEnv({ DB: env.DB, SAFEGUARDING_KEY: key }))!

async function oneResponse() {
  const { id } = await openForm(env.DB)
  const form = (await findForm(env.DB, id))!
  const version = (await liveVersion(env.DB, form))!
  await storeResponse(
    await sealedDb(env.DB),
    form,
    version,
    { submissionId: crypto.randomUUID(), locale: 'en-GB', answers: trusteeAnswers() as never },
    NOW,
  )
  const row = await env.DB.prepare(`SELECT id FROM forms_responses WHERE form_id = ?`)
    .bind(id)
    .first<{ id: string }>()
  const detail = (await readResponse(await sealedDb(env.DB), id, row!.id, EDITOR, NOW))!
  return { form, version, detail }
}

describe('passing a form response to safeguarding', () => {
  it('moves it into the encrypted store under its English labels, and out of the forms tables', async () => {
    const { form, version, detail } = await oneResponse()
    // Its reviews go with it, and their comments go across, as they are words about the person
    // (Ezra, #196).
    const round = crypto.randomUUID()
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO forms_review_rounds (id, response_id, stage, opened_at) VALUES (?, ?, 'chatting', ?)`,
      ).bind(round, detail.id, NOW),
      env.DB.prepare(
        `INSERT INTO forms_reviews (id, round_id, response_id, reviewer, reviewer_name, status, vote, comment, at)
         VALUES (?, ?, ?, 'mail:usr_testreviewer', 'p0.Test Organiser', 'submitted', 'for', 'p0.A made-up worry.', ?)`,
      ).bind(crypto.randomUUID(), round, detail.id, NOW),
      env.DB.prepare(
        `INSERT INTO forms_reviews (id, round_id, response_id, reviewer, reviewer_name, status, vote, at)
         VALUES (?, ?, ?, 'mail:usr_testother', 'p0.Sample Reviewer', 'submitted', 'for', ?)`,
      ).bind(crypto.randomUUID(), round, detail.id, NOW),
    ])
    const content = handoverContent(
      form,
      version,
      detail,
      await reviewCommentsFor(await sealedDb(env.DB), detail.id),
    )
    const s = await store()
    expect(
      await handOverResponse(
        env.DB,
        s,
        { id: detail.id, content, receivedAt: detail.receivedAt },
        { id: EDITOR, name: 'Test Editor' },
        NOW,
      ),
    ).toBe('handed_over')

    const [itemId] = await s.idsFor(`forms_responses:${detail.id}`)
    // The item's id is an HMAC of the response's id, never the id itself (#117).
    expect(itemId).toMatch(/^hi_[A-Za-z0-9_-]{43}$/)
    expect(await s.readBack(detail.id)).toBeNull()
    const copy = await s.readBack(itemId!)
    expect(copy).toEqual({
      sourceForm: 'form',
      content,
      receivedAt: NOW,
      handedOverBy: { id: EDITOR, name: 'Test Editor' },
    })
    const parsed = JSON.parse(copy!.content) as {
      address: string
      answers: { question: string; answer: unknown }[]
      review_comments: { reviewer: string; comment: string }[]
    }
    expect(parsed.address).toBe('sample.fox@example.org')
    expect(parsed.review_comments).toEqual([
      { reviewer: 'Test Organiser', stage: 'chatting', comment: 'A made-up worry.' },
    ])
    expect(parsed.answers).toContainEqual({
      question: 'Why would you like to be a trustee?',
      answer: 'A made-up reason for a test.',
    })

    for (const table of [
      'forms_responses',
      'forms_answers',
      'forms_moves',
      'forms_reviews',
      'forms_review_rounds',
    ]) {
      const column = table === 'forms_responses' ? 'id' : 'response_id'
      const left = await env.DB.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${column} = ?`)
        .bind(detail.id)
        .first<{ n: number }>()
      expect(left?.n).toBe(0)
    }
    const audit = await env.DB.prepare(
      `SELECT actor, target_table FROM audit_log WHERE action = 'pass_to_safeguarding' AND target_id = ?`,
    )
      .bind(itemId)
      .all()
    expect(audit.results).toEqual([{ actor: EDITOR, target_table: 'safeguarding_items' }])
    // No safeguarding entry names the response itself, so its own entries can't be matched.
    const named = await env.DB.prepare(
      `SELECT count(*) AS n FROM audit_log WHERE target_table = 'safeguarding_items' AND target_id = ?`,
    )
      .bind(detail.id)
      .first<{ n: number }>()
    expect(named?.n).toBe(0)
    // Nothing from the response is in the audit log.
    expect(JSON.stringify(audit.results)).not.toContain('example.org')
  })

  it('leaves review comments out when there are none', async () => {
    const { form, version, detail } = await oneResponse()
    const content = handoverContent(
      form,
      version,
      detail,
      await reviewCommentsFor(await sealedDb(env.DB), detail.id),
    )
    expect(JSON.parse(content)).not.toHaveProperty('review_comments')
  })

  it('passes one reviewer comment across on its own, keeping the review and its vote', async () => {
    const { form, detail } = await oneResponse()
    const round = crypto.randomUUID()
    const review = crypto.randomUUID()
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO forms_review_rounds (id, response_id, stage, opened_at) VALUES (?, ?, 'chatting', ?)`,
      ).bind(round, detail.id, NOW),
      env.DB.prepare(
        `INSERT INTO forms_reviews (id, round_id, response_id, reviewer, reviewer_name, status, vote, comment, at)
         VALUES (?, ?, ?, 'mail:usr_testreviewer', 'p0.Test Organiser', 'submitted', 'for', 'p0.A made-up worry.', ?)`,
      ).bind(review, round, detail.id, NOW),
    ])
    const content = reviewCommentContent(form, detail.id, {
      reviewer: 'Test Organiser',
      stage: 'chatting',
      comment: 'A made-up worry.',
    })
    const s = await store()
    const item = {
      id: review,
      content,
      receivedAt: NOW,
      comment: 'A made-up worry.',
      stored: 'p0.A made-up worry.',
    }
    expect(await handOverReviewComment(env.DB, s, item, ACTOR, NOW)).toBe('handed_over')
    // The item's id is keyed on the review and the comment's words, not its time (#117, #343).
    const [stored] = await s.idsFor(`forms_reviews:${review}:A made-up worry.`)
    expect(await s.readBack(stored!)).toEqual({
      sourceForm: 'form',
      content,
      receivedAt: NOW,
      handedOverBy: ACTOR,
    })
    expect(JSON.parse(content)).toEqual({
      form: form.slug,
      response: detail.id,
      review_comment: {
        reviewer: 'Test Organiser',
        stage: 'chatting',
        comment: 'A made-up worry.',
      },
    })
    const row = await env.DB.prepare(`SELECT status, vote, comment FROM forms_reviews WHERE id = ?`)
      .bind(review)
      .first()
    expect(row).toEqual({ status: 'submitted', vote: 'for', comment: null })
    // The response stays where it was.
    expect(
      await env.DB.prepare(`SELECT 1 AS yes FROM forms_responses WHERE id = ?`)
        .bind(detail.id)
        .first(),
    ).toEqual({ yes: 1 })
    const audit = await env.DB.prepare(
      `SELECT actor, target_table FROM audit_log WHERE action = 'pass_to_safeguarding' AND target_id = ?`,
    )
      .bind(stored)
      .all()
    expect(audit.results).toEqual([{ actor: EDITOR, target_table: 'safeguarding_items' }])
    expect(JSON.stringify(audit.results)).not.toContain('made-up worry')
    // Once blanked there is nothing left to pass.
    expect(await handOverReviewComment(env.DB, s, item, ACTOR, NOW)).toBe('not_found')
  })

  it('finishes a comment hand-over that stopped after the copy, under the same item', async () => {
    const { form, detail } = await oneResponse()
    const round = crypto.randomUUID()
    const review = crypto.randomUUID()
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO forms_review_rounds (id, response_id, stage, opened_at) VALUES (?, ?, 'chatting', ?)`,
      ).bind(round, detail.id, NOW),
      env.DB.prepare(
        `INSERT INTO forms_reviews (id, round_id, response_id, reviewer, reviewer_name, status, vote, comment, at)
         VALUES (?, ?, ?, 'mail:usr_testreviewer', 'p0.Test Organiser', 'submitted', 'for', 'p0.A made-up worry.', ?)`,
      ).bind(review, round, detail.id, NOW),
    ])
    const content = reviewCommentContent(form, detail.id, {
      reviewer: 'Test Organiser',
      stage: 'chatting',
      comment: 'A made-up worry.',
    })
    const s = await store()
    // The first try stored its copy, then stopped before the comment was blanked.
    const [first] = await s.idsFor(`forms_reviews:${review}:A made-up worry.`)
    await s.insert({
      id: first!,
      sourceForm: 'form',
      content,
      receivedAt: NOW,
      handedOverAt: NOW,
      handedOverBy: ACTOR,
    })
    const item = {
      id: review,
      content,
      receivedAt: NOW,
      comment: 'A made-up worry.',
      stored: 'p0.A made-up worry.',
    }
    expect(await handOverReviewComment(env.DB, s, item, ACTOR, NOW)).toBe('handed_over')
    const audit = await env.DB.prepare(
      `SELECT target_id FROM audit_log WHERE action = 'pass_to_safeguarding' AND target_id = ?`,
    )
      .bind(first)
      .all()
    expect(audit.results).toHaveLength(1)
    expect(
      await env.DB.prepare(`SELECT comment FROM forms_reviews WHERE id = ?`).bind(review).first(),
    ).toEqual({ comment: null })
  })

  it('finishes a comment hand-over left part-way during a key rotation, and no other (#264)', async () => {
    const { form, detail } = await oneResponse()
    const round = crypto.randomUUID()
    const review = crypto.randomUUID()
    const untouched = crypto.randomUUID()
    // Sealed, as every comment is once the daily job has run (ADR-0015).
    const { keys } = await sealedDb(env.DB)
    const sealedWorry = await seal(
      keys,
      reviewPlace(round, 'mail:usr_testreviewer', 'comment'),
      'A made-up worry.',
    )
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO forms_review_rounds (id, response_id, stage, opened_at) VALUES (?, ?, 'chatting', ?)`,
      ).bind(round, detail.id, NOW),
      env.DB.prepare(
        `INSERT INTO forms_reviews (id, round_id, response_id, reviewer, reviewer_name, status, vote, comment, at)
         VALUES (?, ?, ?, 'mail:usr_testreviewer', 'p0.Test Organiser', 'submitted', 'for', ?, ?)`,
      ).bind(review, round, detail.id, sealedWorry, NOW),
      // Another reviewer's comment, never passed on: it must stay.
      env.DB.prepare(
        `INSERT INTO forms_reviews (id, round_id, response_id, reviewer, reviewer_name, status, vote, comment, at)
         VALUES (?, ?, ?, 'mail:usr_testother', 'p0.Test Volunteer', 'submitted', 'against', 'p0.A made-up aside.', ?)`,
      ).bind(untouched, round, detail.id, NOW + 5),
    ])
    const content = reviewCommentContent(form, detail.id, {
      reviewer: 'Test Organiser',
      stage: 'chatting',
      comment: 'A made-up worry.',
    })
    // The copy was stored under v1, then the hand-over stopped before the comment was blanked.
    const old = await store()
    const [first] = await old.idsFor(`forms_reviews:${review}:A made-up worry.`)
    await old.insert({
      id: first!,
      sourceForm: 'form',
      content,
      receivedAt: NOW,
      handedOverAt: NOW,
      handedOverBy: ACTOR,
    })
    // Runbook step 6: v2 is the key, v1 the previous one, and the task finishes what was left.
    const rotating = (await storeFromEnv({
      DB: env.DB,
      SAFEGUARDING_KEY: makeTestKey(2),
      SAFEGUARDING_KEY_PREVIOUS: key,
    }))!
    expect(
      await finishInterruptedHandovers(env.DB, rotating, (await sealedDb(env.DB)).keys, NOW + 30),
    ).toBe(1)
    const rows = await env.DB.prepare(
      `SELECT id, vote, comment FROM forms_reviews WHERE id IN (?, ?) ORDER BY vote DESC`,
    )
      .bind(review, untouched)
      .all()
    expect(rows.results).toEqual([
      { id: review, vote: 'for', comment: null },
      { id: untouched, vote: 'against', comment: 'p0.A made-up aside.' },
    ])
    const audit = await env.DB.prepare(
      `SELECT actor, target_id FROM audit_log WHERE action = 'pass_to_safeguarding' AND target_id = ?`,
    )
      .bind(first)
      .all()
    // Once, in the name of whoever started it.
    expect(audit.results).toEqual([{ actor: EDITOR, target_id: first }])
    // Run again, it finds nothing left to finish.
    expect(
      await finishInterruptedHandovers(env.DB, rotating, (await sealedDb(env.DB)).keys, NOW + 60),
    ).toBe(0)
  })

  it('still finds the copy after the review is saved again with the same comment (#343)', async () => {
    const { form, detail } = await oneResponse()
    const round = crypto.randomUUID()
    const review = crypto.randomUUID()
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO forms_review_rounds (id, response_id, stage, opened_at) VALUES (?, ?, 'chatting', ?)`,
      ).bind(round, detail.id, NOW),
      env.DB.prepare(
        `INSERT INTO forms_reviews (id, round_id, response_id, reviewer, reviewer_name, status, vote, comment, at)
         VALUES (?, ?, ?, 'mail:usr_testreviewer', 'p0.Test Organiser', 'submitted', 'for', 'p0.A made-up worry.', ?)`,
      ).bind(review, round, detail.id, NOW),
    ])
    const content = reviewCommentContent(form, detail.id, {
      reviewer: 'Test Organiser',
      stage: 'chatting',
      comment: 'A made-up worry.',
    })
    const s = await store()
    // The first try stored its copy, then stopped before the comment was blanked.
    const [first] = await s.idsFor(`forms_reviews:${review}:A made-up worry.`)
    await s.insert({
      id: first!,
      sourceForm: 'form',
      content,
      receivedAt: NOW,
      handedOverAt: NOW,
      handedOverBy: ACTOR,
    })
    // The reviewer changes only their vote: `at` moves on and the comment stays.
    await env.DB.prepare(`UPDATE forms_reviews SET vote = 'against', at = ? WHERE id = ?`)
      .bind(NOW + 20, review)
      .run()

    // A rotation finds the first copy and finishes it, under v2 with v1 as the previous key.
    const rotating = (await storeFromEnv({
      DB: env.DB,
      SAFEGUARDING_KEY: makeTestKey(2),
      SAFEGUARDING_KEY_PREVIOUS: key,
    }))!
    expect(
      await finishInterruptedHandovers(env.DB, rotating, (await sealedDb(env.DB)).keys, NOW + 30),
    ).toBe(1)
    expect(
      await env.DB.prepare(`SELECT vote, comment FROM forms_reviews WHERE id = ?`)
        .bind(review)
        .first(),
    ).toEqual({ vote: 'against', comment: null })
    const audit = await env.DB.prepare(
      `SELECT actor FROM audit_log WHERE action = 'pass_to_safeguarding' AND target_id = ?`,
    )
      .bind(first)
      .all()
    expect(audit.results).toEqual([{ actor: EDITOR }])
  })

  it('finishes on the route too after the review is saved again, with no second copy (#343)', async () => {
    const { form, detail } = await oneResponse()
    const round = crypto.randomUUID()
    const review = crypto.randomUUID()
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO forms_review_rounds (id, response_id, stage, opened_at) VALUES (?, ?, 'chatting', ?)`,
      ).bind(round, detail.id, NOW),
      env.DB.prepare(
        `INSERT INTO forms_reviews (id, round_id, response_id, reviewer, reviewer_name, status, vote, comment, at)
         VALUES (?, ?, ?, 'mail:usr_testreviewer', 'p0.Test Organiser', 'submitted', 'for', 'p0.A made-up worry.', ?)`,
      ).bind(review, round, detail.id, NOW),
    ])
    const before = reviewCommentContent(form, detail.id, {
      reviewer: 'Test Organiser',
      stage: 'chatting',
      comment: 'A made-up worry.',
    })
    const s = await store()
    const [first] = await s.idsFor(`forms_reviews:${review}:A made-up worry.`)
    await s.insert({
      id: first!,
      sourceForm: 'form',
      content: before,
      receivedAt: NOW,
      handedOverAt: NOW,
      handedOverBy: ACTOR,
    })
    // Saved again later, under a new community name: the time and the name change, the words don't.
    await env.DB.prepare(
      `UPDATE forms_reviews SET at = ?, reviewer_name = 'p0.Test Organiser Two' WHERE id = ?`,
    )
      .bind(NOW + 20, review)
      .run()
    const retry = {
      id: review,
      content: reviewCommentContent(form, detail.id, {
        reviewer: 'Test Organiser Two',
        stage: 'chatting',
        comment: 'A made-up worry.',
      }),
      receivedAt: NOW + 20,
      comment: 'A made-up worry.',
      stored: 'p0.A made-up worry.',
    }
    expect(await handOverReviewComment(env.DB, s, retry, ACTOR, NOW + 30)).toBe('handed_over')
    // Still one item for the concern: the first copy, as it was made.
    expect(await s.readBack(first!)).toMatchObject({ content: before, receivedAt: NOW })
    const items = await env.DB.prepare(
      `SELECT target_id FROM audit_log WHERE action = 'pass_to_safeguarding' AND target_id = ?`,
    )
      .bind(first)
      .all()
    expect(items.results).toHaveLength(1)
    expect(
      await env.DB.prepare(`SELECT comment FROM forms_reviews WHERE id = ?`).bind(review).first(),
    ).toEqual({ comment: null })
  })

  it('keeps a comment written after the copy was made', async () => {
    const { detail } = await oneResponse()
    const round = crypto.randomUUID()
    const review = crypto.randomUUID()
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO forms_review_rounds (id, response_id, stage, opened_at) VALUES (?, ?, 'chatting', ?)`,
      ).bind(round, detail.id, NOW),
      env.DB.prepare(
        `INSERT INTO forms_reviews (id, round_id, response_id, reviewer, reviewer_name, status, vote, comment, at)
         VALUES (?, ?, ?, 'mail:usr_testreviewer', 'p0.Test Organiser', 'submitted', 'for', 'p0.A newer made-up note.', ?)`,
      ).bind(review, round, detail.id, NOW),
    ])
    const s = await store()
    const item = {
      id: review,
      content: '{}',
      receivedAt: NOW,
      comment: 'An older made-up note.',
      stored: 'p0.An older made-up note.',
    }
    expect(await handOverReviewComment(env.DB, s, item, ACTOR, NOW)).toBe('not_found')
    expect(
      await env.DB.prepare(`SELECT comment FROM forms_reviews WHERE id = ?`).bind(review).first(),
    ).toEqual({ comment: 'p0.A newer made-up note.' })
  })

  it('keeps the comment if the copy in the store does not match', async () => {
    const { detail } = await oneResponse()
    const round = crypto.randomUUID()
    const review = crypto.randomUUID()
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO forms_review_rounds (id, response_id, stage, opened_at) VALUES (?, ?, 'chatting', ?)`,
      ).bind(round, detail.id, NOW),
      env.DB.prepare(
        `INSERT INTO forms_reviews (id, round_id, response_id, reviewer, reviewer_name, status, vote, comment, at)
         VALUES (?, ?, ?, 'mail:usr_testreviewer', 'p0.Test Organiser', 'submitted', 'for', 'p0.A made-up worry.', ?)`,
      ).bind(review, round, detail.id, NOW),
    ])
    const s = await store()
    const broken = { idsFor: s.idsFor, insert: s.insert, readBack: async () => null }
    await expect(
      handOverReviewComment(
        env.DB,
        broken,
        {
          id: review,
          content: '{}',
          receivedAt: NOW,
          comment: 'A made-up worry.',
          stored: 'p0.A made-up worry.',
        },
        ACTOR,
        NOW,
      ),
    ).rejects.toThrow('handover_copy_mismatch')
    const row = await env.DB.prepare(`SELECT comment FROM forms_reviews WHERE id = ?`)
      .bind(review)
      .first()
    expect(row).toEqual({ comment: 'p0.A made-up worry.' })
  })

  it('changes nothing for a response that is not there', async () => {
    const unknown = crypto.randomUUID()
    const s = await store()
    expect(
      await handOverResponse(
        env.DB,
        s,
        { id: unknown, content: '{}', receivedAt: NOW },
        { id: EDITOR, name: 'Test Editor' },
        NOW,
      ),
    ).toBe('not_found')
    const [itemId] = await s.idsFor(`forms_responses:${unknown}`)
    expect(await s.readBack(itemId!)).toBeNull()
  })
})
