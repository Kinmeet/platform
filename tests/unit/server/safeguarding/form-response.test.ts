import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { handoverContent, readResponse, storeResponse } from '../../../../server/forms/responses'
import { findForm, liveVersion } from '../../../../server/forms/store'
import { handOverResponse } from '../../../../server/safeguarding/handover'
import { storeFromEnv } from '../../../../server/safeguarding/store'
import { EDITOR, openForm, trusteeAnswers } from '../../helpers/forms-v2'
import { makeTestKey } from './test-key'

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
    env.DB,
    form,
    version,
    { submissionId: crypto.randomUUID(), locale: 'en-GB', answers: trusteeAnswers() as never },
    NOW,
  )
  const row = await env.DB.prepare(`SELECT id FROM forms_responses WHERE form_id = ?`)
    .bind(id)
    .first<{ id: string }>()
  const detail = (await readResponse(env.DB, id, row!.id, EDITOR, NOW))!
  return { form, version, detail }
}

describe('passing a form response to safeguarding', () => {
  it('moves it into the encrypted store under its English labels, and out of the forms tables', async () => {
    const { form, version, detail } = await oneResponse()
    const content = handoverContent(form, version, detail)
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
    }
    expect(parsed.address).toBe('sample.fox@example.org')
    expect(parsed.answers).toContainEqual({
      question: 'Why would you like to be a trustee?',
      answer: 'A made-up reason for a test.',
    })

    for (const table of ['forms_responses', 'forms_answers', 'forms_moves']) {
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
