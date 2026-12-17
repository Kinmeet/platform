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
import { decryptRecord, encryptRecord, keyringFrom } from '../../../../server/safeguarding/crypto'
import {
  finishInterruptedHandovers,
  handOverResponse,
  handOverResponseFromEvent,
} from '../../../../server/safeguarding/handover'
import {
  encryptedStore,
  storeFromEnv,
  type HandedOverItem,
  type SafeguardingStore,
} from '../../../../server/safeguarding/store'
import { safeguardingAuditDeleteAfter } from '../../../../server/utils/retention'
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
/** Who passes it on: a made-up person. */
const HANDER = { id: EDITOR, name: 'Test Editor' }
/** The store's id for the response: an HMAC of it under the test key (#117). */
const itemId = async () => (await (await store()).idsFor(`forms_responses:${item.id}`))[0]!

const stillThere = async () =>
  (await env.DB.prepare('SELECT 1 FROM forms_responses WHERE id = ?').bind(item.id).first()) !==
  null

async function handOverAudit() {
  const { results } = await env.DB.prepare(
    `SELECT * FROM audit_log WHERE action = 'pass_to_safeguarding' AND target_id = ?`,
  )
    .bind(await itemId())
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
    await handOverResponse(env.DB, await store(), item, HANDER, NOW)
    const text = JSON.stringify(await handOverAudit())
    for (const word of [...SECRET_WORDS, 'trustee']) expect(text).not.toContain(word)
  })

  it('counts only once', async () => {
    await handOverResponse(env.DB, await store(), item, HANDER, NOW)
    expect(await handOverResponse(env.DB, await store(), item, HANDER, NOW + 100)).toBe('not_found')
    expect(await handOverAudit()).toHaveLength(1)
  })

  it('keeps its audit entry 6 years, not the usual 2, pending area 2 (#117)', async () => {
    await handOverResponse(env.DB, await store(), item, HANDER, NOW)
    const [entry] = (await handOverAudit()) as { delete_after: number }[]
    expect(entry!.delete_after).toBe(safeguardingAuditDeleteAfter(NOW))
    const years = (entry!.delete_after - NOW) / (365.25 * 24 * 60 * 60)
    expect(years).toBeGreaterThan(5.99)
    expect(years).toBeLessThan(6.01)
    const opened = await (await store()).open(await itemId(), 'test-reader', NOW + 10)
    expect(opened).not.toBeNull()
    const open = await env.DB.prepare(
      `SELECT delete_after FROM audit_log WHERE action = 'open_safeguarding_item' AND target_id = ?`,
    )
      .bind(await itemId())
      .first<{ delete_after: number }>()
    expect(open!.delete_after).toBe(safeguardingAuditDeleteAfter(NOW + 10))
  })

  it('stores one copy when the same response is passed on twice at once (#126)', async () => {
    // Both hand-overs look for a copy before either stores one, so the race really happens.
    const inner = await store()
    let waiting = 0
    let release!: () => void
    const bothLooked = new Promise<void>((resolve) => (release = resolve))
    let first = 0
    const racing: typeof inner = {
      ...inner,
      async readBack(id) {
        const found = await inner.readBack(id)
        if (first++ < 2) {
          if (++waiting === 2) release()
          await bothLooked
        }
        return found
      },
    }
    const outcomes = await Promise.all([
      handOverResponse(env.DB, racing, item, HANDER, NOW),
      handOverResponse(env.DB, racing, item, HANDER, NOW),
    ])
    // One moves it; the other meets the same copy, then finds the response gone.
    expect(outcomes.sort()).toEqual(['handed_over', 'not_found'])
    const rows = await env.DB.prepare(`SELECT count(*) AS n FROM safeguarding_items WHERE id = ?`)
      .bind(await itemId())
      .first<{ n: number }>()
    expect(rows!.n).toBe(1)
    expect(await handOverAudit()).toHaveLength(1)
    expect(await stillThere()).toBe(false)
  })

  it('leaves no other action able to reach a passed response', async () => {
    await handOverResponse(env.DB, await store(), item, HANDER, NOW)
    expect(await recordEvent(env.DB, version, item.id, 'outcome_told', EDITOR, NOW + 100)).toBe(
      'not_found',
    )
    expect(
      await moveResponse(
        await sealedDb(env.DB),
        version,
        item.id,
        { transition: 'chat', reason: null },
        { id: EDITOR, canMove: true, canDecide: true },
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
      handOverResponse(env.DB, encryptedStore(broken, ring!), item, HANDER, NOW),
    ).rejects.toThrow()
    expect(await stillThere()).toBe(true)
    expect(await handOverAudit()).toEqual([])
  })

  it('keeps the response, and a retry finishes the move without a second copy', async () => {
    await expect(
      handOverResponse(mainWithFailingBatch, await store(), item, HANDER, NOW),
    ).rejects.toThrow()
    // Copied, but still in the main database: visible and retryable.
    expect(await (await store()).readBack(await itemId())).not.toBeNull()
    expect(await stillThere()).toBe(true)
    expect(await handOverAudit()).toEqual([])

    expect(await handOverResponse(env.DB, await store(), item, HANDER, NOW + 60)).toBe(
      'handed_over',
    )
    // The first copy stands, with its own hand-over time.
    const opened = await (await store()).open(await itemId(), 'test-reader', NOW + 1000)
    expect(opened?.handedOverAt).toBe(NOW)
    expect(await stillThere()).toBe(false)
    expect(await handOverAudit()).toHaveLength(1)
  })

  it('refuses to delete the response if the copy in the store does not match', async () => {
    await (
      await store()
    ).insert({
      id: await itemId(),
      sourceForm: 'form',
      content: '{"answers":"Something else."}',
      receivedAt: NOW,
      handedOverAt: NOW,
    })
    await expect(handOverResponse(env.DB, await store(), item, HANDER, NOW)).rejects.toThrow(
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
    expect(await handOverResponseFromEvent(event({ DB: env.DB }), item, HANDER)).toBe('unavailable')
    expect(errors.mock.calls).toEqual([
      [JSON.stringify({ code: 'safeguarding_store_unavailable' })],
    ])
    expect(await stillThere()).toBe(true)
  })

  it('never logs or throws anything from the response', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const thrown: unknown[] = []
    const copy = {
      sourceForm: 'form' as const,
      receivedAt: NOW,
      handedOverAt: NOW,
    }
    // A copy that does not match, then a copy under the item's id that this key can't decrypt.
    const other = (await storeFromEnv({ DB: env.DB, SAFEGUARDING_KEY: makeTestKey() }))!
    for (const [n, writer] of [await store(), other].entries()) {
      // A fresh response for each case, so each starts from its own item id.
      if (n === 1) {
        const { id } = await openForm(env.DB)
        const form = (await findForm(env.DB, id))!
        const live = (await liveVersion(env.DB, form))!
        await storeResponse(
          await sealedDb(env.DB),
          form,
          live,
          {
            submissionId: crypto.randomUUID(),
            locale: 'en-GB',
            answers: trusteeAnswers() as never,
          },
          NOW,
        )
        const row = await env.DB.prepare(`SELECT id FROM forms_responses WHERE form_id = ?`)
          .bind(id)
          .first<{ id: string }>()
        const detail = (await readResponse(await sealedDb(env.DB), id, row!.id, EDITOR, NOW))!
        item = { id: detail.id, content: handoverContent(form, live, detail), receivedAt: NOW }
      }
      await writer.insert({
        ...copy,
        id: await itemId(),
        content: JSON.stringify({ answers: 'A made-up reason for a test.' }),
      })
      await handOverResponse(env.DB, await store(), item, HANDER, NOW).catch((error: unknown) =>
        thrown.push(error),
      )
      expect(
        await handOverResponseFromEvent(event({ DB: env.DB, SAFEGUARDING_KEY: key }), item, HANDER),
      ).toBe('unavailable')
      expect(await stillThere()).toBe(true)
    }
    expect(thrown.map((error) => (error as Error).message)).toEqual([
      'handover_copy_mismatch',
      'safeguarding_decrypt_failed',
    ])
    const text = JSON.stringify([errors.mock.calls, thrown.map((e) => String(e))])
    for (const word of SECRET_WORDS) expect(text).not.toContain(word)
  })

  it('keeps one copy through a whole rotation, finishing a hand-over left part-way (#264)', async () => {
    // Runbook: a hand-over fails part-way under v1, v1 becomes the previous key, the records are
    // re-encrypted under v2 keeping their ids (step 6), and only then is v1 removed (step 7).
    const old = key
    await expect(
      handOverResponse(mainWithFailingBatch, await store(), item, HANDER, NOW),
    ).rejects.toThrow()
    const first = await itemId()
    const next = makeTestKey(2)
    const both = (await keyringFrom(next, old))!
    const row = await env.DB.prepare(
      'SELECT key_version, iv, ciphertext FROM safeguarding_items WHERE id = ?',
    )
      .bind(first)
      .first<{ key_version: number; iv: number[]; ciphertext: number[] }>()
    const plaintext = await decryptRecord(both, first, {
      keyVersion: row!.key_version,
      iv: new Uint8Array(row!.iv),
      ciphertext: new Uint8Array(row!.ciphertext),
    })
    const again = await encryptRecord(both, first, plaintext)
    await env.DB.prepare(
      'UPDATE safeguarding_items SET key_version = ?, iv = ?, ciphertext = ? WHERE id = ?',
    )
      .bind(again.keyVersion, again.iv, again.ciphertext, first)
      .run()
    const rotating = (await storeFromEnv({
      DB: env.DB,
      SAFEGUARDING_KEY: next,
      SAFEGUARDING_KEY_PREVIOUS: old,
    }))!

    expect(
      await finishInterruptedHandovers(env.DB, rotating, (await sealedDb(env.DB)).keys, NOW + 30),
    ).toBe(1)
    expect(await stillThere()).toBe(false)

    // Step 7: v1 is gone. A late retry finds nothing to move and stores nothing.
    key = next
    expect(await handOverResponse(env.DB, await store(), item, HANDER, NOW + 60)).toBe('not_found')
    const items = await env.DB.prepare('SELECT id FROM safeguarding_items WHERE id IN (?, ?)')
      .bind(first, await itemId())
      .all()
    expect(items.results).toEqual([{ id: first }])
    const { results } = await env.DB.prepare(
      `SELECT actor, target_id FROM audit_log WHERE action = 'pass_to_safeguarding'
         AND target_id IN (?, ?)`,
    )
      .bind(first, await itemId())
      .all()
    // In the name of whoever started the hand-over.
    expect(results).toEqual([{ actor: HANDER.id, target_id: first }])
    // The copy still opens with the new key alone.
    expect(await (await store()).readBack(first)).toMatchObject({ receivedAt: NOW })
  })

  it('finishes nothing, and moves nothing, for a response that was never copied', async () => {
    const rotating = (await storeFromEnv({
      DB: env.DB,
      SAFEGUARDING_KEY: makeTestKey(2),
      SAFEGUARDING_KEY_PREVIOUS: key,
    }))!
    expect(
      await finishInterruptedHandovers(env.DB, rotating, (await sealedDb(env.DB)).keys, NOW),
    ).toBe(0)
    expect(await stillThere()).toBe(true)
  })

  it('finds the copy made under the previous key after a rotation, and makes no second', async () => {
    const old = key
    await handOverResponse(mainWithFailingBatch, await store(), item, HANDER, NOW).catch(
      () => undefined,
    )
    const first = await itemId()
    const rotated = (await storeFromEnv({
      DB: env.DB,
      SAFEGUARDING_KEY: makeTestKey(2),
      SAFEGUARDING_KEY_PREVIOUS: old,
    }))!
    const [current, previous] = await rotated.idsFor(`forms_responses:${item.id}`)
    expect(previous).toBe(first)
    expect(await handOverResponse(env.DB, rotated, item, HANDER, NOW + 60)).toBe('handed_over')
    expect(await rotated.readBack(current!)).toBeNull()
    expect(await rotated.readBack(first)).toMatchObject({ receivedAt: NOW })
    const { results } = await env.DB.prepare(
      `SELECT target_id FROM audit_log WHERE action = 'pass_to_safeguarding' AND target_id IN (?, ?)`,
    )
      .bind(current, first)
      .all()
    expect(results).toEqual([{ target_id: first }])
  })
})

describe('the hand-over through the interface alone', () => {
  it('works with any store that keeps the interface', async () => {
    const kept = new Map<string, HandedOverItem>()
    const elsewhere: SafeguardingStore = {
      async idsFor(source) {
        return [`test:${source}`]
      },
      async insert(next) {
        if (!kept.has(next.id)) kept.set(next.id, next)
      },
      async readBack(id) {
        const found = kept.get(id)
        return found
          ? {
              sourceForm: found.sourceForm,
              content: found.content,
              receivedAt: found.receivedAt,
              handedOverBy: found.handedOverBy,
            }
          : null
      },
      async list() {
        throw new Error('not used by the hand-over')
      },
      async open() {
        throw new Error('not used by the hand-over')
      },
    }
    expect(await handOverResponse(env.DB, elsewhere, item, HANDER, NOW + 5)).toBe('handed_over')
    expect(kept.get(`test:forms_responses:${item.id}`)).toMatchObject({
      handedOverAt: NOW + 5,
      handedOverBy: HANDER,
    })
    expect(await stillThere()).toBe(false)
  })
})
