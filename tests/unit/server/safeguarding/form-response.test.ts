import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { handoverContent, readResponse, storeResponse } from '../../../../server/forms/responses'
import { findForm, liveVersion } from '../../../../server/forms/store'
import { handOverResponse } from '../../../../server/safeguarding/handover'
import { storeFromEnv } from '../../../../server/safeguarding/store'
import { EDITOR, openForm, trusteeAnswers } from '../../helpers/forms-v2'
import { makeTestKey } from './test-key'
import { sealedDb } from '../../helpers/sealed-db'

// "Pass to safeguarding" for an ADR-0011 response (SG6, #173). Made-up test data only.
const NOW = Math.floor(Date.now() / 1000)
let key: string

beforeEach(() => {
  key = makeTestKey()
})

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
    const content = handoverContent(form, version, detail)
    // A review of it goes with it, not across: reviewers' words stay out of the store (#173).
    const round = crypto.randomUUID()
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO forms_review_rounds (id, response_id, stage, opened_at) VALUES (?, ?, 'chatting', ?)`,
      ).bind(round, detail.id, NOW),
      env.DB.prepare(
        `INSERT INTO forms_reviews (id, round_id, response_id, reviewer, reviewer_name, status, vote, at)
         VALUES (?, ?, ?, 'mail:usr_testreviewer', 'p0.Test Organiser', 'submitted', 'for', ?)`,
      ).bind(crypto.randomUUID(), round, detail.id, NOW),
    ])
    const s = await store()
    expect(
      await handOverResponse(
        env.DB,
        s,
        { id: detail.id, content, receivedAt: detail.receivedAt },
        EDITOR,
        NOW,
      ),
    ).toBe('handed_over')

    const copy = await s.readBack(detail.id)
    expect(copy).toEqual({ sourceForm: 'form', content, receivedAt: NOW })
    const parsed = JSON.parse(copy!.content) as {
      address: string
      answers: { question: string; answer: unknown }[]
    }
    expect(parsed.address).toBe('sample.fox@example.org')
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
      .bind(detail.id)
      .all()
    expect(audit.results).toEqual([{ actor: EDITOR, target_table: 'safeguarding_items' }])
    // Nothing from the response is in the audit log.
    expect(JSON.stringify(audit.results)).not.toContain('example.org')
  })

  it('changes nothing for a response that is not there', async () => {
    const unknown = crypto.randomUUID()
    const s = await store()
    expect(
      await handOverResponse(
        env.DB,
        s,
        { id: unknown, content: '{}', receivedAt: NOW },
        EDITOR,
        NOW,
      ),
    ).toBe('not_found')
    expect(await s.readBack(unknown)).toBeNull()
  })
})
