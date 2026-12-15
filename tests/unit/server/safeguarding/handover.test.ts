import { env } from 'cloudflare:test'
import type { H3Event } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  handoverContent,
  moveResponse,
  readResponse,
  recordEvent,
  storeResponse,
} from '../../../../server/forms/responses'
import { findForm, liveVersion, type StoredVersion } from '../../../../server/forms/store'
import { keyringFrom } from '../../../../server/safeguarding/crypto'
import {
  handOverResponse,
  handOverResponseFromEvent,
} from '../../../../server/safeguarding/handover'
import {
  encryptedStore,
  storeFromEnv,
  type HandedOverItem,
  type SafeguardingStore,
} from '../../../../server/safeguarding/store'
import { EDITOR, openForm, trusteeAnswers } from '../../helpers/forms-v2'
import { makeTestKey } from './test-key'
import { sealedDb } from '../../helpers/sealed-db'

// The safety of "Pass to safeguarding" (#36, SG6, Nadia's condition 5 on #95): insert, verify,
// then delete, so a failure part-way leaves the response where it was and a retry finishes it.
// Ported from the ADR-0010 hand-over's tests when that went (ADR-0011 phase 4). The store
// refuses every delete, so each test uses a fresh response. Made-up test data only.
const NOW = Math.floor(Date.now() / 1000)
const SECRET_WORDS = ['Sample Fox', 'sample.fox@example.org', 'A made-up reason for a test.']

let key: string
let version: StoredVersion
let item: { id: string; content: string; receivedAt: number }

beforeEach(async () => {
  key = makeTestKey()
  const { id } = await openForm(env.DB)
  const form = (await findForm(env.DB, id))!
  version = (await liveVersion(env.DB, form))!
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
  item = { id: detail.id, content: handoverContent(form, version, detail), receivedAt: NOW }
})

afterEach(() => vi.restoreAllMocks())

const store = async () => (await storeFromEnv({ DB: env.DB, SAFEGUARDING_KEY: key }))!

const stillThere = async () =>
  (await env.DB.prepare('SELECT 1 FROM forms_responses WHERE id = ?').bind(item.id).first()) !==
  null

async function handOverAudit() {
  const { results } = await env.DB.prepare(
    `SELECT * FROM audit_log WHERE action = 'pass_to_safeguarding' AND target_id = ?`,
  )
    .bind(item.id)
    .all()
  return results
}

/** A database whose every statement fails, to stand in for an outage. */
const broken = {
  prepare() {
    throw new Error('made_up_outage')
  },
  batch() {
    throw new Error('made_up_outage')
  },
} as unknown as D1Database

/** The main database, but its batch (the delete and the audit entry) fails. */
const mainWithFailingBatch = new Proxy(env.DB, {
  get(target, name) {
    if (name === 'batch') return () => Promise.reject(new Error('made_up_outage'))
    const value = Reflect.get(target, name) as unknown
    return typeof value === 'function' ? value.bind(target) : value
  },
})

describe('pass to safeguarding', () => {
  it('writes nothing from the response into the audit log', async () => {
    await handOverResponse(env.DB, await store(), item, EDITOR, NOW)
    const text = JSON.stringify(await handOverAudit())
    for (const word of [...SECRET_WORDS, 'trustee']) expect(text).not.toContain(word)
  })

  it('counts only once', async () => {
    await handOverResponse(env.DB, await store(), item, EDITOR, NOW)
    expect(await handOverResponse(env.DB, await store(), item, EDITOR, NOW + 100)).toBe('not_found')
    expect(await handOverAudit()).toHaveLength(1)
  })

  it('leaves no other action able to reach a passed response', async () => {
    await handOverResponse(env.DB, await store(), item, EDITOR, NOW)
    expect(await recordEvent(env.DB, version, item.id, 'outcome_told', EDITOR, NOW + 100)).toBe(
      'not_found',
    )
    expect(
      await moveResponse(
        await sealedDb(env.DB),
        version,
        item.id,
        { transition: 'chat', reason: null },
        { id: EDITOR, canDecide: true },
        NOW + 100,
      ),
    ).toBe('not_found')
    const { results } = await env.DB.prepare(
      `SELECT action FROM audit_log WHERE action != 'pass_to_safeguarding' AND target_id = ?
         AND action != 'view_form_response'`,
    )
      .bind(item.id)
      .all()
    expect(results).toEqual([])
  })
})

describe('a failure part-way', () => {
  it('leaves the response where it was if the store cannot be written', async () => {
    const ring = await keyringFrom(key, undefined)
    await expect(
      handOverResponse(env.DB, encryptedStore(broken, ring!), item, EDITOR, NOW),
    ).rejects.toThrow()
    expect(await stillThere()).toBe(true)
    expect(await handOverAudit()).toEqual([])
  })

  it('keeps the response, and a retry finishes the move without a second copy', async () => {
    await expect(
      handOverResponse(mainWithFailingBatch, await store(), item, EDITOR, NOW),
    ).rejects.toThrow()
    // Copied, but still in the main database: visible and retryable.
    expect(await (await store()).readBack(item.id)).not.toBeNull()
    expect(await stillThere()).toBe(true)
    expect(await handOverAudit()).toEqual([])

    expect(await handOverResponse(env.DB, await store(), item, EDITOR, NOW + 60)).toBe(
      'handed_over',
    )
    // The first copy stands, with its own hand-over time.
    const opened = await (await store()).open(item.id, 'test-reader', NOW + 1000)
    expect(opened?.handedOverAt).toBe(NOW)
    expect(await stillThere()).toBe(false)
    expect(await handOverAudit()).toHaveLength(1)
  })

  it('refuses to delete the response if the copy in the store does not match', async () => {
    await (
      await store()
    ).insert({
      id: item.id,
      sourceForm: 'form',
      content: '{"answers":"Something else."}',
      receivedAt: NOW,
      handedOverAt: NOW,
    })
    await expect(handOverResponse(env.DB, await store(), item, EDITOR, NOW)).rejects.toThrow(
      /handover_copy_mismatch/,
    )
    expect(await stillThere()).toBe(true)
    expect(await handOverAudit()).toEqual([])
  })
})

describe('errors', () => {
  const event = (environment: object) =>
    ({ context: { cloudflare: { env: environment } } }) as unknown as H3Event

  it('refuses without the key, moving nothing', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await handOverResponseFromEvent(event({ DB: env.DB }), item, EDITOR)).toBe('unavailable')
    expect(errors.mock.calls).toEqual([
      [JSON.stringify({ code: 'safeguarding_store_unavailable' })],
    ])
    expect(await stillThere()).toBe(true)
  })

  it('never logs or throws anything from the response', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    // A copy that does not match, then a copy under a key the Worker does not hold.
    await (
      await store()
    ).insert({
      id: item.id,
      sourceForm: 'form',
      content: JSON.stringify({ answers: 'A made-up reason for a test.' }),
      receivedAt: NOW,
      handedOverAt: NOW,
    })
    const thrown: unknown[] = []
    for (const secret of [key, makeTestKey()]) {
      const s = await storeFromEnv({ DB: env.DB, SAFEGUARDING_KEY: secret })
      await handOverResponse(env.DB, s!, item, EDITOR, NOW).catch((error: unknown) =>
        thrown.push(error),
      )
      expect(
        await handOverResponseFromEvent(
          event({ DB: env.DB, SAFEGUARDING_KEY: secret }),
          item,
          EDITOR,
        ),
      ).toBe('unavailable')
    }
    expect(thrown.map((error) => (error as Error).message)).toEqual([
      'handover_copy_mismatch',
      'safeguarding_decrypt_failed',
    ])
    const text = JSON.stringify([errors.mock.calls, thrown.map((e) => String(e))])
    for (const word of SECRET_WORDS) expect(text).not.toContain(word)
    expect(await stillThere()).toBe(true)
  })
})

describe('the hand-over through the interface alone', () => {
  it('works with any store that keeps the interface', async () => {
    const kept = new Map<string, HandedOverItem>()
    const elsewhere: SafeguardingStore = {
      async insert(next) {
        if (!kept.has(next.id)) kept.set(next.id, next)
      },
      async readBack(id) {
        const found = kept.get(id)
        return found
          ? { sourceForm: found.sourceForm, content: found.content, receivedAt: found.receivedAt }
          : null
      },
      async list() {
        throw new Error('not used by the hand-over')
      },
      async open() {
        throw new Error('not used by the hand-over')
      },
    }
    expect(await handOverResponse(env.DB, elsewhere, item, EDITOR, NOW + 5)).toBe('handed_over')
    expect(kept.get(item.id)?.handedOverAt).toBe(NOW + 5)
    expect(await stillThere()).toBe(false)
  })
})
