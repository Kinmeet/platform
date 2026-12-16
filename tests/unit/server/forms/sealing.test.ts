import { env } from 'cloudflare:test'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  dataKeyringFrom,
  isSealed,
  open,
  seal,
  sealedVersion,
} from '../../../../server/crypto/envelope'
import { liveVersion, findForm } from '../../../../server/forms/store'
import {
  moveResponse,
  readResponse,
  exportResponses,
  storeResponse,
} from '../../../../server/forms/responses'
import {
  addressPlace,
  answerPlace,
  CLEAR_MARK,
  reasonPlace,
  resealForms,
  reviewPlace,
  type SealedDb,
} from '../../../../server/forms/sealing'
import { reviewCommentsFor, unlinkSecretStatements } from '../../../../server/forms/reviews'
import { EDITOR, SECOND, openForm, trusteeAnswers } from '../../helpers/forms-v2'
import { SEALING_ENV, TEST_BLIND_INDEX_KEY, sealedDb } from '../../helpers/sealed-db'

// Standard-tier encryption of the forms (plan 22, D-43, ADR-0015, #224). Made-up data only.
const NOW = Math.floor(Date.now() / 1000)
const WHY = 'A made-up reason for a test.'
const REASON = 'A made-up decision reason.'
const REVIEWER = 'Test Reviewer'
const COMMENT = 'A made-up review comment.'

async function stored(sdb: SealedDb) {
  const made = await openForm(env.DB)
  const form = (await findForm(env.DB, made.id))!
  const version = (await liveVersion(env.DB, form))!
  const submissionId = crypto.randomUUID()
  await storeResponse(
    sdb,
    form,
    version,
    { submissionId, locale: 'en-GB', answers: trusteeAnswers() as never },
    NOW,
  )
  const row = await env.DB.prepare(`SELECT id FROM forms_responses WHERE submission_id = ?`)
    .bind(submissionId)
    .first<{ id: string }>()
  const decider = { id: SECOND, canMove: true, canDecide: true }
  await moveResponse(sdb, version, row!.id, { transition: 'chat', reason: null }, decider, NOW)
  await moveResponse(sdb, version, row!.id, { transition: 'appoint', reason: REASON }, decider, NOW)
  return { form, version, id: row!.id }
}

/** Every text value in the forms tables that hold personal data, as the database has it. */
async function everythingStored(responseId: string): Promise<string> {
  const parts = await env.DB.batch([
    env.DB.prepare(`SELECT * FROM forms_responses WHERE id = ?`).bind(responseId),
    env.DB.prepare(`SELECT * FROM forms_answers WHERE response_id = ?`).bind(responseId),
    env.DB.prepare(`SELECT * FROM forms_moves WHERE response_id = ?`).bind(responseId),
    env.DB.prepare(`SELECT * FROM forms_reviews WHERE response_id = ?`).bind(responseId),
  ])
  return JSON.stringify(parts.map((p) => p.results))
}

/**
 * A review round on a response with one submitted review, its name and comment sealed, or marked
 * as left in clear as migration 0016 leaves a review stored before it.
 */
async function reviewed(
  sdb: SealedDb,
  responseId: string,
  { legacy = false, withComment = true, round = crypto.randomUUID() } = {},
) {
  const reviewer = `mail:usr_${crypto.randomUUID().slice(0, 8)}`
  const name = legacy
    ? `${CLEAR_MARK}${REVIEWER}`
    : await seal(sdb.keys, reviewPlace(round, reviewer, 'reviewer_name'), REVIEWER)
  const comment = !withComment
    ? null
    : legacy
      ? `${CLEAR_MARK}${COMMENT}`
      : await seal(sdb.keys, reviewPlace(round, reviewer, 'comment'), COMMENT)
  await env.DB.batch([
    env.DB.prepare(
      `INSERT OR IGNORE INTO forms_review_rounds (id, response_id, stage, opened_at, closed_at)
       VALUES (?, ?, 'chatting', ?, ?)`,
    ).bind(round, responseId, NOW, NOW),
    env.DB.prepare(
      `INSERT INTO forms_reviews (id, round_id, response_id, reviewer, reviewer_name, status, vote, comment, at)
       VALUES (?, ?, ?, ?, ?, 'submitted', 'for', ?, ?)`,
    ).bind(crypto.randomUUID(), round, responseId, reviewer, name, comment, NOW),
  ])
  return { round, reviewer }
}

async function rotatedKeys(): Promise<SealedDb> {
  const raw = crypto.getRandomValues(new Uint8Array(32))
  const next = `v2.${btoa(String.fromCharCode(...raw))}`
  const keys = await dataKeyringFrom(next, SEALING_ENV.DATA_KEY)
  return { db: env.DB, keys: keys!, indexKey: TEST_BLIND_INDEX_KEY }
}

describe('what the database holds', () => {
  it('keeps no answer, address, reason or review in clear', async () => {
    const sdb = await sealedDb(env.DB)
    const { id } = await stored(sdb)
    await reviewed(sdb, id)
    const raw = await everythingStored(id)
    expect(raw).toContain('e1.v1.')
    for (const plain of [WHY, 'Sample Fox', 'sample.fox@example.org', REASON, REVIEWER, COMMENT])
      expect(raw.toLowerCase()).not.toContain(plain.toLowerCase())
  })

  it('reads back what was stored, and a reader sees it as it was sent', async () => {
    const sdb = await sealedDb(env.DB)
    const { form, id } = await stored(sdb)
    const detail = await readResponse(sdb, form.id, id, EDITOR, NOW)
    expect(detail?.answers).toMatchObject({ why: WHY, call_name: 'Sample Fox' })
    expect(detail?.address).toBe('sample.fox@example.org')
    expect(detail?.moves.at(-1)?.reason).toBe(REASON)
    const { responses } = await exportResponses(sdb, form.id, EDITOR, NOW)
    expect(responses.find((r) => r.id === id)?.answers.why).toBe(WHY)
  })

  it('cannot open an answer copied to another response', async () => {
    const sdb = await sealedDb(env.DB)
    const a = await stored(sdb)
    const b = await stored(sdb)
    const row = await env.DB.prepare(
      `SELECT value FROM forms_answers WHERE response_id = ? AND field_id = 'why'`,
    )
      .bind(a.id)
      .first<{ value: string }>()
    await env.DB.prepare(
      `UPDATE forms_answers SET value = ? WHERE response_id = ? AND field_id = 'why'`,
    )
      .bind(row!.value, b.id)
      .run()
    await expect(readResponse(sdb, b.form.id, b.id, EDITOR, NOW)).rejects.toThrow(
      'envelope_open_failed',
    )
    await env.DB.prepare(`DELETE FROM forms_answers WHERE response_id = ?`).bind(b.id).run()
  })

  it('cannot open an address, reason or review comment copied to another row', async () => {
    const sdb = await sealedDb(env.DB)
    const a = await stored(sdb)
    const b = await stored(sdb)
    const copy = async (sql: string, select: string) => {
      const row = await env.DB.prepare(select).bind(a.id).first<{ v: string }>()
      await env.DB.prepare(sql).bind(row!.v, b.id).run()
    }
    await copy(
      `UPDATE forms_responses SET address_ciphertext = ? WHERE id = ?`,
      `SELECT address_ciphertext AS v FROM forms_responses WHERE id = ?`,
    )
    await expect(readResponse(sdb, b.form.id, b.id, EDITOR, NOW)).rejects.toThrow(
      'envelope_open_failed',
    )

    const c = await stored(sdb)
    const d = await stored(sdb)
    const reason = await env.DB.prepare(
      `SELECT reason FROM forms_moves WHERE response_id = ? AND reason IS NOT NULL`,
    )
      .bind(c.id)
      .first<{ reason: string }>()
    await env.DB.prepare(
      `UPDATE forms_moves SET reason = ? WHERE response_id = ? AND reason IS NOT NULL`,
    )
      .bind(reason!.reason, d.id)
      .run()
    await expect(readResponse(sdb, d.form.id, d.id, EDITOR, NOW)).rejects.toThrow(
      'envelope_open_failed',
    )

    // A comment copied to another reviewer's row in the same round won't open; that reviewer's
    // own name, which is untouched, still does (Kit, #269).
    const e = await stored(sdb)
    const first = await reviewed(sdb, e.id)
    const second = await reviewed(sdb, e.id, { round: first.round, withComment: false })
    await env.DB.prepare(
      `UPDATE forms_reviews SET comment = (SELECT comment FROM forms_reviews WHERE reviewer = ?)
       WHERE reviewer = ?`,
    )
      .bind(first.reviewer, second.reviewer)
      .run()
    const own = await env.DB.prepare(`SELECT reviewer_name FROM forms_reviews WHERE reviewer = ?`)
      .bind(second.reviewer)
      .first<{ reviewer_name: string }>()
    expect(
      await open(
        sdb.keys,
        reviewPlace(first.round, second.reviewer, 'reviewer_name'),
        own!.reviewer_name,
      ),
    ).toBe(REVIEWER)
    await expect(reviewCommentsFor(sdb, e.id)).rejects.toThrow('envelope_open_failed')

    // A comment moved into the name column of its own row, reviewer unchanged, won't open as a name.
    const f = await stored(sdb)
    const mine = await reviewed(sdb, f.id)
    expect(await reviewCommentsFor(sdb, f.id)).toEqual([
      { reviewer: REVIEWER, stage: 'chatting', comment: COMMENT },
    ])
    await env.DB.prepare(`UPDATE forms_reviews SET reviewer_name = comment WHERE reviewer = ?`)
      .bind(mine.reviewer)
      .run()
    const swapped = await env.DB.prepare(
      `SELECT reviewer_name, comment FROM forms_reviews WHERE reviewer = ?`,
    )
      .bind(mine.reviewer)
      .first<{ reviewer_name: string; comment: string }>()
    expect(
      await open(sdb.keys, reviewPlace(mine.round, mine.reviewer, 'comment'), swapped!.comment),
    ).toBe(COMMENT)
    await expect(
      open(
        sdb.keys,
        reviewPlace(mine.round, mine.reviewer, 'reviewer_name'),
        swapped!.reviewer_name,
      ),
    ).rejects.toThrow('envelope_open_failed')
    await expect(reviewCommentsFor(sdb, f.id)).rejects.toThrow('envelope_open_failed')
    await env.DB.prepare(`DELETE FROM forms_responses WHERE id IN (?, ?, ?, ?, ?, ?)`)
      .bind(a.id, b.id, c.id, d.id, e.id, f.id)
      .run()
  })

  it('refuses a value that is neither sealed nor marked as left in clear', async () => {
    const sdb = await sealedDb(env.DB)
    const { form, id } = await stored(sdb)
    await env.DB.prepare(
      `UPDATE forms_answers SET value = ? WHERE response_id = ? AND field_id = 'why'`,
    )
      .bind(`e1.v1.${'A'.repeat(54)}.${'A'.repeat(16)}.${'A'.repeat(22)}`, id)
      .run()
    await expect(readResponse(sdb, form.id, id, EDITOR, NOW)).rejects.toThrow(
      'envelope_open_failed',
    )
    await env.DB.prepare(`DELETE FROM forms_answers WHERE response_id = ?`).bind(id).run()
  })
})

describe('data left in clear by migration 0016', () => {
  async function legacy() {
    const sdb = await sealedDb(env.DB)
    const { form, id } = await stored(sdb)
    // As the migration leaves a row stored before it: marked, and the address in the old column.
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE forms_answers SET value = ? WHERE response_id = ? AND field_id = 'why'`,
      ).bind(`${CLEAR_MARK}${JSON.stringify(WHY)}`, id),
      env.DB.prepare(
        `UPDATE forms_responses SET address = ?, address_ciphertext = NULL, address_index = NULL
         WHERE id = ?`,
      ).bind('sample.fox@example.org', id),
      env.DB.prepare(
        `UPDATE forms_moves SET reason = ? WHERE response_id = ? AND reason IS NOT NULL`,
      ).bind(`${CLEAR_MARK}${REASON}`, id),
    ])
    return { sdb, form, id }
  }

  it('is read as it was until the daily job seals it, and then still reads the same', async () => {
    const { sdb, form, id } = await legacy()
    const before = await readResponse(sdb, form.id, id, EDITOR, NOW)
    expect(before?.answers.why).toBe(WHY)
    expect(before?.address).toBe('sample.fox@example.org')
    expect(before?.moves.at(-1)?.reason).toBe(REASON)

    const counts = await resealForms(sdb)
    expect(counts.answers).toBeGreaterThanOrEqual(1)
    expect(counts.addresses).toBeGreaterThanOrEqual(1)
    expect(counts.reasons).toBeGreaterThanOrEqual(1)

    const raw = await everythingStored(id)
    expect(raw).not.toContain(WHY)
    expect(raw).not.toContain(REASON)
    expect(raw).not.toContain('sample.fox@example.org')
    const row = await env.DB.prepare(
      `SELECT address, address_ciphertext, address_index FROM forms_responses WHERE id = ?`,
    )
      .bind(id)
      .first<{ address: string | null; address_ciphertext: string; address_index: string }>()
    expect(row?.address).toBeNull()
    expect(await open(sdb.keys, addressPlace(id), row!.address_ciphertext)).toBe(
      'sample.fox@example.org',
    )
    expect(row?.address_index).toMatch(/^[0-9a-f]{64}$/)

    const after = await readResponse(sdb, form.id, id, EDITOR, NOW)
    expect(after?.answers).toEqual(before?.answers)
    expect(after?.moves).toEqual(before?.moves)
  })

  it('seals a review name and comment left in clear, and they read the same after', async () => {
    const sdb = await sealedDb(env.DB)
    const { id } = await stored(sdb)
    await reviewed(sdb, id, { legacy: true })
    const before = await reviewCommentsFor(sdb, id)
    expect(before).toEqual([{ reviewer: REVIEWER, stage: 'chatting', comment: COMMENT }])

    // Run until nothing is left: other tests' rows may share the batch.
    for (let i = 0; i < 20; i++) if ((await resealForms(sdb)).reviews === 0) break
    const row = await env.DB.prepare(
      `SELECT reviewer_name, comment FROM forms_reviews WHERE response_id = ?`,
    )
      .bind(id)
      .first<{ reviewer_name: string; comment: string }>()
    expect(isSealed(row!.reviewer_name)).toBe(true)
    expect(isSealed(row!.comment)).toBe(true)
    expect(await everythingStored(id)).not.toContain(COMMENT)
    expect(await reviewCommentsFor(sdb, id)).toEqual(before)
  })

  it('seals the name on a review with no comment, and leaves the comment empty', async () => {
    const sdb = await sealedDb(env.DB)
    const { id } = await stored(sdb)
    const { round, reviewer } = await reviewed(sdb, id, { legacy: true, withComment: false })
    for (let i = 0; i < 20; i++) if ((await resealForms(sdb)).reviews === 0) break
    const row = await env.DB.prepare(
      `SELECT reviewer_name, comment FROM forms_reviews WHERE response_id = ?`,
    )
      .bind(id)
      .first<{ reviewer_name: string; comment: string | null }>()
    expect(isSealed(row!.reviewer_name)).toBe(true)
    expect(row?.comment).toBeNull()
    expect(
      await open(sdb.keys, reviewPlace(round, reviewer, 'reviewer_name'), row!.reviewer_name),
    ).toBe(REVIEWER)
  })

  it('seals the placeholder name a secret vote is left with once unlinked', async () => {
    const sdb = await sealedDb(env.DB)
    const { id } = await stored(sdb)
    await reviewed(sdb, id)
    // The round is closed, so unlinking rewrites the vote under a random `secret:` reviewer.
    await env.DB.batch(unlinkSecretStatements(env.DB, id, 'chatting', NOW))
    const unlinked = await env.DB.prepare(
      `SELECT round_id, reviewer, reviewer_name FROM forms_reviews WHERE response_id = ?`,
    )
      .bind(id)
      .first<{ round_id: string; reviewer: string; reviewer_name: string }>()
    expect(unlinked?.reviewer).toMatch(/^secret:/)
    expect(unlinked?.reviewer_name).toBe(`${CLEAR_MARK}-`)

    for (let i = 0; i < 20; i++) if ((await resealForms(sdb)).reviews === 0) break
    const after = await env.DB.prepare(
      `SELECT reviewer_name FROM forms_reviews WHERE id IN
      (SELECT id FROM forms_reviews WHERE response_id = ?)`,
    )
      .bind(id)
      .first<{ reviewer_name: string }>()
    expect(isSealed(after!.reviewer_name)).toBe(true)
    expect(
      await open(
        sdb.keys,
        reviewPlace(unlinked!.round_id, unlinked!.reviewer, 'reviewer_name'),
        after!.reviewer_name,
      ),
    ).toBe('-')
  })

  it('never overwrites a review changed since the job read it', async () => {
    const sdb = await sealedDb(env.DB)
    const { id } = await stored(sdb)
    await reviewed(sdb, id, { legacy: true })
    const changed = `${CLEAR_MARK}A changed made-up comment.`
    // The job reads the row, then the comment changes before its write: the write must miss.
    let swapped = false
    const racing = new Proxy(env.DB, {
      get(target, prop, receiver) {
        if (prop === 'prepare')
          return (sql: string) => {
            const statement = target.prepare(sql)
            if (!swapped && sql.trimStart().startsWith('UPDATE forms_reviews')) {
              swapped = true
              return {
                bind: (...args: unknown[]) => ({
                  run: async () => {
                    await target
                      .prepare(`UPDATE forms_reviews SET comment = ? WHERE response_id = ?`)
                      .bind(changed, id)
                      .run()
                    return statement.bind(...args).run()
                  },
                }),
              }
            }
            return statement
          }
        const value = Reflect.get(target, prop, receiver)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
    await resealForms({ ...sdb, db: racing as D1Database })
    expect(swapped).toBe(true)
    const row = await env.DB.prepare(`SELECT comment FROM forms_reviews WHERE response_id = ?`)
      .bind(id)
      .first<{ comment: string }>()
    // The change survived; the next run seals it.
    expect(row?.comment).toBe(changed)
  })

  it('leaves a value that does not open as it is, counts it, and carries on', async () => {
    const sdb = await sealedDb(env.DB)
    const { id } = await stored(sdb)
    await env.DB.prepare(
      `UPDATE forms_answers SET value = ? WHERE response_id = ? AND field_id = 'why'`,
    )
      .bind(`e1.v9.${'A'.repeat(54)}.${'A'.repeat(16)}.${'A'.repeat(22)}`, id)
      .run()
    const bad = `e1.v9.${'A'.repeat(54)}.${'A'.repeat(16)}.${'A'.repeat(22)}`
    const counts = await resealForms(sdb)
    expect(counts.failed).toBeGreaterThanOrEqual(1)
    const left = await env.DB.prepare(
      `SELECT value FROM forms_answers WHERE response_id = ? AND field_id = 'why'`,
    )
      .bind(id)
      .first<{ value: string }>()
    expect(left?.value).toBe(bad)
    await env.DB.prepare(`DELETE FROM forms_answers WHERE response_id = ?`).bind(id).run()
  })
})

describe('key rotation', () => {
  it('seals everything again with the new key, and it opens once the old key is gone', async () => {
    const { form, id } = await stored(await sealedDb(env.DB))
    await reviewed(await sealedDb(env.DB), id)
    const rotating = await rotatedKeys()
    // Run until nothing is left, as the daily job would over several days.
    for (let i = 0; i < 20; i++) {
      const c = await resealForms(rotating)
      if (c.answers + c.addresses + c.reasons + c.reviews === 0) break
    }
    const answer = await env.DB.prepare(
      `SELECT value FROM forms_answers WHERE response_id = ? AND field_id = 'why'`,
    )
      .bind(id)
      .first<{ value: string }>()
    expect(sealedVersion(answer!.value)).toBe(2)
    const newOnly = { ...rotating, keys: { current: rotating.keys.current } }
    const detail = await readResponse(newOnly, form.id, id, EDITOR, NOW)
    expect(detail?.answers.why).toBe(WHY)
    expect(detail?.address).toBe('sample.fox@example.org')
    expect(detail?.moves.at(-1)?.reason).toBe(REASON)
    const review = await env.DB.prepare(
      `SELECT reviewer_name, comment FROM forms_reviews WHERE response_id = ?`,
    )
      .bind(id)
      .first<{ reviewer_name: string; comment: string }>()
    expect(sealedVersion(review!.reviewer_name)).toBe(2)
    expect(sealedVersion(review!.comment)).toBe(2)
    expect(await reviewCommentsFor(newOnly, id)).toEqual([
      { reviewer: REVIEWER, stage: 'chatting', comment: COMMENT },
    ])
  })

  it('seals with the place each column is read from', async () => {
    const sdb = await sealedDb(env.DB)
    const sealed = await seal(sdb.keys, answerPlace('r', 'why'), '"x"')
    expect(isSealed(sealed)).toBe(true)
    await expect(open(sdb.keys, reasonPlace('r'), sealed)).rejects.toThrow('envelope_open_failed')
  })
})

interface Task {
  run(event: { context: unknown }): Promise<{ result: unknown }>
}

describe('the daily job', () => {
  let task: Task
  beforeAll(async () => {
    // Nitro provides defineTask as a global in the built app.
    ;(globalThis as { defineTask?: (definition: Task) => Task }).defineTask = (definition) =>
      definition
    task = (await import('../../../../server/tasks/crypto/reseal-forms')).default as Task
  })

  // Other tests leave values under keys this run doesn't have: each test starts clean, so none
  // depends on the order they run in (Kit, #269).
  beforeEach(async () => {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM forms_answers'),
      env.DB.prepare('DELETE FROM forms_moves'),
      env.DB.prepare('DELETE FROM forms_reviews'),
      env.DB.prepare('DELETE FROM forms_review_rounds'),
      env.DB.prepare('DELETE FROM forms_responses'),
    ])
  })
  const run = (e: unknown) => task.run(e as { context: unknown })
  const withKeys = (db: D1Database) => ({
    context: { cloudflare: { env: { DB: db, ...SEALING_ENV } } },
  })

  it('fails loudly without the keys, and logs a code only', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const logs = vi.spyOn(console, 'log').mockImplementation(() => {})
    await expect(run({ context: { cloudflare: { env: { DB: env.DB } } } })).rejects.toThrow(
      'reseal_keys_missing',
    )
    await stored(await sealedDb(env.DB))
    await expect(run(withKeys(env.DB))).resolves.toMatchObject({ result: expect.any(Object) })
    const logged = [...errors.mock.calls, ...logs.mock.calls].flat().join('\n')
    expect(logged).toContain('reseal_keys_missing')
    expect(logged).toContain('reseal_done')
    expect(logged).not.toContain(SEALING_ENV.DATA_KEY)
    vi.restoreAllMocks()
  })

  it('reports values that will not open as a failed run, with counts only', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const { id } = await stored(await sealedDb(env.DB))
    await env.DB.prepare(
      `UPDATE forms_answers SET value = ? WHERE response_id = ? AND field_id = 'why'`,
    )
      .bind(`e1.v9.${'A'.repeat(54)}.${'A'.repeat(16)}.${'A'.repeat(22)}`, id)
      .run()
    await expect(run(withKeys(env.DB))).rejects.toThrow('reseal_values_unopened')
    const logged = errors.mock.calls.flat().join('\n')
    expect(JSON.parse(logged)).toMatchObject({
      code: 'reseal_values_unopened',
      sealed: { failed: 1 },
    })
    vi.restoreAllMocks()
  })

  it('reports a failed write as reseal_failed, not as a value that will not open', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const { id } = await stored(await sealedDb(env.DB))
    await env.DB.prepare(
      `UPDATE forms_answers SET value = ? WHERE response_id = ? AND field_id = 'why'`,
    )
      .bind(`${CLEAR_MARK}${JSON.stringify(WHY)}`, id)
      .run()
    const failing = new Proxy(env.DB, {
      get(target, prop, receiver) {
        if (prop === 'prepare')
          return (sql: string) =>
            sql.trimStart().startsWith('UPDATE')
              ? {
                  bind: () => ({
                    run: () => Promise.reject(new Error(`D1_ERROR: made-up failure ${WHY}`)),
                  }),
                }
              : target.prepare(sql)
        const value = Reflect.get(target, prop, receiver)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
    await expect(run(withKeys(failing as D1Database))).rejects.toThrow('reseal_failed')
    const logged = errors.mock.calls.flat().join('\n')
    expect(logged).toBe(JSON.stringify({ code: 'reseal_failed' }))
    expect(logged).not.toContain(WHY)
    vi.restoreAllMocks()
  })
})
