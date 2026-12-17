import { env } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import { openForm, trusteeAnswers } from '../../helpers/forms-v2'
import { findForm, liveVersion } from '../../../../server/forms/store'
import { storeResponse } from '../../../../server/forms/responses'
import { sealedDb } from '../../helpers/sealed-db'

// Migration 0013's constraints on reviews (#173). Made-up data only.
async function round() {
  const { id } = await openForm(env.DB)
  const form = (await findForm(env.DB, id))!
  const version = (await liveVersion(env.DB, form))!
  await storeResponse(await sealedDb(env.DB), form, version, {
    submissionId: crypto.randomUUID(),
    locale: 'en-GB',
    answers: trusteeAnswers() as never,
  })
  const response = (await env.DB.prepare(`SELECT id FROM forms_responses WHERE form_id = ?`)
    .bind(id)
    .first<{ id: string }>())!.id
  const roundId = crypto.randomUUID()
  await env.DB.prepare(
    `INSERT INTO forms_review_rounds (id, response_id, stage, opened_at) VALUES (?, ?, 'chatting', unixepoch())`,
  )
    .bind(roundId, response)
    .run()
  return { response, roundId }
}

const insert = (
  r: { response: string; roundId: string },
  status: string,
  vote: string | null,
  scores: string | null,
  comment: string | null,
  reviewer = 'mail:usr_testreviewer',
) =>
  env.DB.prepare(
    `INSERT INTO forms_reviews (id, round_id, response_id, reviewer, reviewer_name, status, vote, scores, comment, at)
     VALUES (?, ?, ?, ?, 'p0.Test Organiser', ?, ?, ?, ?, unixepoch())`,
  )
    // Rows written straight into the table, as migration 0016 leaves text it found in clear.
    .bind(
      crypto.randomUUID(),
      r.roundId,
      r.response,
      reviewer,
      status,
      vote,
      scores,
      comment === null ? null : `p0.${comment}`,
    )
    .run()

describe('forms_reviews (migration 0013)', () => {
  it('holds a vote or marks, never both, and nothing a reviewer wrote once conflicted', async () => {
    const r = await round()
    await expect(insert(r, 'submitted', 'for', '{"a":1}', null)).rejects.toThrow(/CHECK/)
    await expect(insert(r, 'submitted', null, null, null)).rejects.toThrow(/CHECK/)
    await expect(insert(r, 'submitted', 'maybe', null, null)).rejects.toThrow(/CHECK/)
    await expect(insert(r, 'conflicted', null, null, 'A made-up note.')).rejects.toThrow(/CHECK/)
    await expect(insert(r, 'submitted', 'for', null, 'x'.repeat(2001))).rejects.toThrow(/CHECK/)
    await insert(r, 'submitted', 'for', null, 'A made-up note.')
    // One review per reviewer per round.
    await expect(insert(r, 'submitted', 'against', null, null)).rejects.toThrow(/UNIQUE/)
    await insert(r, 'conflicted', null, null, null, 'mail:usr_testother')
  })

  it('allows one open round per response', async () => {
    const r = await round()
    await expect(
      env.DB.prepare(
        `INSERT INTO forms_review_rounds (id, response_id, stage, opened_at) VALUES (?, ?, 'chatting', unixepoch())`,
      )
        .bind(crypto.randomUUID(), r.response)
        .run(),
    ).rejects.toThrow(/UNIQUE/)
  })

  it('records the three review actions against the response in the audit log', async () => {
    const r = await round()
    for (const action of [
      'review_form_response',
      'declare_review_conflict',
      'release_form_reviews',
    ])
      await env.DB.prepare(
        `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
         VALUES (?, unixepoch(), 'mail:usr_testreviewer', ?, 'forms_responses', ?, unixepoch() + 10)`,
      )
        .bind(crypto.randomUUID(), action, r.response)
        .run()
    await expect(
      env.DB.prepare(
        `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
         VALUES (?, unixepoch(), 'mail:usr_testreviewer', 'review_form_response', 'forms_forms', ?, unixepoch() + 10)`,
      )
        .bind(crypto.randomUUID(), r.response)
        .run(),
      // The rules moved from a CHECK to the audit_actions table in 0024 (#228).
    ).rejects.toThrow(/audit_action_unknown/)
  })
})
