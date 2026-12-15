import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it, vi } from 'vitest'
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
  type SealedDb,
} from '../../../../server/forms/sealing'
import { EDITOR, SECOND, openForm, trusteeAnswers } from '../../helpers/forms-v2'
import { SEALING_ENV, TEST_BLIND_INDEX_KEY, sealedDb } from '../../helpers/sealed-db'

// Standard-tier encryption of the forms (plan 22, D-43, ADR-0015, #224). Made-up data only.
const NOW = Math.floor(Date.now() / 1000)
const WHY = 'A made-up reason for a test.'
const REASON = 'A made-up decision reason.'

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
  const decider = { id: SECOND, canDecide: true }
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
  ])
  return JSON.stringify(parts.map((p) => p.results))
}

async function rotatedKeys(): Promise<SealedDb> {
  const raw = crypto.getRandomValues(new Uint8Array(32))
  const next = `v2.${btoa(String.fromCharCode(...raw))}`
  const keys = await dataKeyringFrom(next, SEALING_ENV.DATA_KEY)
  return { db: env.DB, keys: keys!, indexKey: TEST_BLIND_INDEX_KEY }
}

describe('what the database holds', () => {
  it('keeps no answer, address or reason in clear', async () => {
    const { id } = await stored(await sealedDb(env.DB))
    const raw = await everythingStored(id)
    for (const plain of [WHY, 'Sample Fox', 'sample.fox@example.org', REASON])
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

  it('fails loudly without the keys, and logs a code only', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const logs = vi.spyOn(console, 'log').mockImplementation(() => {})
    const run = (e: unknown) => task.run(e as { context: unknown })
    await expect(run({ context: { cloudflare: { env: { DB: env.DB } } } })).rejects.toThrow(
      'reseal_keys_missing',
    )
    // The rotation test above left values under a key this run doesn't have: start clean.
    await env.DB.batch([
      env.DB.prepare('DELETE FROM forms_answers'),
      env.DB.prepare('DELETE FROM forms_moves'),
      env.DB.prepare('DELETE FROM forms_reviews'),
      env.DB.prepare('DELETE FROM forms_review_rounds'),
      env.DB.prepare('DELETE FROM forms_responses'),
    ])
    await stored(await sealedDb(env.DB))
    await expect(
      run({ context: { cloudflare: { env: { DB: env.DB, ...SEALING_ENV } } } }),
    ).resolves.toMatchObject({ result: expect.any(Object) })
    const logged = [...errors.mock.calls, ...logs.mock.calls].flat().join('\n')
    expect(logged).toContain('reseal_keys_missing')
    expect(logged).toContain('reseal_done')
    expect(logged).not.toContain(SEALING_ENV.DATA_KEY)
    vi.restoreAllMocks()
  })
})
