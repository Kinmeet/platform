import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  boardNumbers,
  quarterOf,
  storeFromEnv,
  type HandedOverItem,
  type SafeguardingStore,
} from '../../../../server/safeguarding/store'
import { deleteExpiredRows } from '../../../../server/utils/db/deletion'
import { makeTestKey } from './test-key'

// The lead's casework (design D, 16 December 2026): where an item is up to, sealed notes, and
// the board's numbers. Made-up test data only. Nothing here can be deleted, so each test uses
// fresh ids and looks only at what it made.
const RECEIVED = 1_793_000_000
const LEAD = { id: 'mail:test-lead', name: 'Test Lead' }
const NOTE = 'Made-up note: replied by email and offered a call.'

let ids: string[]
let key: string

beforeEach(() => {
  ids = [crypto.randomUUID(), crypto.randomUUID()]
  key = makeTestKey()
})

const item = (id: string, handedOverAt: number): HandedOverItem => ({
  id,
  sourceForm: 'hello',
  content: JSON.stringify({ message: 'Made-up disclosure.' }),
  receivedAt: RECEIVED,
  handedOverAt,
})

async function store(secret = key): Promise<SafeguardingStore> {
  const made = await storeFromEnv({ DB: env.DB, SAFEGUARDING_KEY: secret })
  if (!made) throw new Error('store not set up')
  return made
}

async function audit(id: string, action: string) {
  const { results } = await env.DB.prepare(
    `SELECT actor, target_table FROM audit_log WHERE action = ? AND target_id = ?`,
  )
    .bind(action, id)
    .all()
  return results
}

describe('where an item is up to', () => {
  it('starts new, changes when the lead sets it, and audits each change', async () => {
    const s = await store()
    await s.insert(item(ids[0]!, RECEIVED + 10))
    expect((await s.list()).find((row) => row.id === ids[0])?.status).toBe('new')

    expect(await s.setStatus(ids[0]!, 'handling', LEAD.id, RECEIVED + 20)).toBe(true)
    expect(await s.setStatus(ids[0]!, 'closed', LEAD.id, RECEIVED + 30)).toBe(true)
    expect((await s.list()).find((row) => row.id === ids[0])?.status).toBe('closed')
    expect((await s.open(ids[0]!, LEAD.id, RECEIVED + 40))?.status).toBe('closed')
    expect(await audit(ids[0]!, 'set_safeguarding_status')).toEqual([
      { actor: LEAD.id, target_table: 'safeguarding_items' },
      { actor: LEAD.id, target_table: 'safeguarding_items' },
    ])
  })

  it('answers false for an unknown item and records nothing', async () => {
    expect(await (await store()).setStatus(ids[1]!, 'closed', LEAD.id, RECEIVED)).toBe(false)
    expect(await audit(ids[1]!, 'set_safeguarding_status')).toEqual([])
  })

  it('refuses a stage that is not one of the three, and any delete', async () => {
    const s = await store()
    await s.insert(item(ids[0]!, RECEIVED + 10))
    await s.setStatus(ids[0]!, 'handling', LEAD.id, RECEIVED + 20)
    await expect(
      env.DB.prepare(`UPDATE safeguarding_status SET status = 'done' WHERE item_id = ?`)
        .bind(ids[0]!)
        .run(),
    ).rejects.toThrow()
    await expect(
      env.DB.prepare('DELETE FROM safeguarding_status WHERE item_id = ?').bind(ids[0]!).run(),
    ).rejects.toThrow(/safeguarding_status_no_delete/)
  })
})

describe("the lead's notes", () => {
  it('are sealed, returned with the item oldest first, and audited', async () => {
    const s = await store()
    await s.insert(item(ids[0]!, RECEIVED + 10))
    const first = await s.addNote(ids[0]!, NOTE, LEAD, RECEIVED + 20)
    await s.addNote(ids[0]!, 'Made-up second note.', LEAD, RECEIVED + 30)
    expect(first).toEqual({ id: first!.id, text: NOTE, addedAt: RECEIVED + 20, addedBy: LEAD })

    const opened = await s.open(ids[0]!, LEAD.id, RECEIVED + 40)
    expect(opened?.notes.map((note) => note.text)).toEqual([NOTE, 'Made-up second note.'])
    expect(opened?.notes[0]?.addedBy).toEqual(LEAD)
    expect((await s.list()).find((row) => row.id === ids[0])?.lastNoteAt).toBe(RECEIVED + 30)
    expect(await audit(ids[0]!, 'add_safeguarding_note')).toHaveLength(2)

    const row = await env.DB.prepare('SELECT * FROM safeguarding_notes WHERE id = ?')
      .bind(first!.id)
      .first<Record<string, unknown>>()
    expect(Object.keys(row!).sort()).toEqual(
      ['added_at', 'ciphertext', 'id', 'item_id', 'iv', 'key_version'].sort(),
    )
    const stored = new TextDecoder().decode(new Uint8Array(row!.ciphertext as number[]))
    for (const word of ['Made-up', 'Test Lead', 'test-lead']) expect(stored).not.toContain(word)
  })

  it("can't be moved to another item, changed or deleted", async () => {
    const s = await store()
    await s.insert(item(ids[0]!, RECEIVED + 10))
    await s.insert(item(ids[1]!, RECEIVED + 11))
    const note = await s.addNote(ids[0]!, NOTE, LEAD, RECEIVED + 20)
    await expect(
      env.DB.prepare('UPDATE safeguarding_notes SET item_id = ? WHERE id = ?')
        .bind(ids[1]!, note!.id)
        .run(),
    ).rejects.toThrow(/safeguarding_notes_insert_only/)
    await expect(
      env.DB.prepare('DELETE FROM safeguarding_notes WHERE id = ?').bind(note!.id).run(),
    ).rejects.toThrow(/safeguarding_notes_insert_only/)
  })

  it("won't open under a binding it wasn't sealed for", async () => {
    // A note copied to another item fails to decrypt: its ciphertext is bound to its item.
    const s = await store()
    await s.insert(item(ids[0]!, RECEIVED + 10))
    await s.insert(item(ids[1]!, RECEIVED + 11))
    const note = await s.addNote(ids[0]!, NOTE, LEAD, RECEIVED + 20)
    const row = await env.DB.prepare('SELECT * FROM safeguarding_notes WHERE id = ?')
      .bind(note!.id)
      .first<{ key_version: number; iv: number[]; ciphertext: number[] }>()
    await env.DB.prepare(
      `INSERT INTO safeguarding_notes (id, item_id, key_version, iv, ciphertext, added_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        note!.id + '-copy',
        ids[1]!,
        row!.key_version,
        new Uint8Array(row!.iv),
        new Uint8Array(row!.ciphertext),
        RECEIVED + 21,
      )
      .run()
    await expect(s.open(ids[1]!, LEAD.id, RECEIVED + 30)).rejects.toThrow(
      /^safeguarding_decrypt_failed$/,
    )
    // Nothing was recorded for the failed opening.
    expect(await audit(ids[1]!, 'open_safeguarding_item')).toEqual([])
  })

  it('answers null for an unknown item and stores nothing', async () => {
    expect(await (await store()).addNote(ids[1]!, NOTE, LEAD, RECEIVED)).toBeNull()
    const row = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM safeguarding_notes WHERE item_id = ?',
    )
      .bind(ids[1]!)
      .first<{ n: number }>()
    expect(row?.n).toBe(0)
  })

  it('are never touched by the deletion job', async () => {
    const s = await store()
    await s.insert(item(ids[0]!, RECEIVED + 10))
    await s.setStatus(ids[0]!, 'closed', LEAD.id, RECEIVED + 15)
    const note = await s.addNote(ids[0]!, NOTE, LEAD, RECEIVED + 20)
    await deleteExpiredRows(env.DB, RECEIVED + 100 * 365 * 24 * 60 * 60)
    const kept = await env.DB.prepare('SELECT id FROM safeguarding_notes WHERE id = ?')
      .bind(note!.id)
      .first()
    expect(kept).not.toBeNull()
    expect((await s.list()).find((row) => row.id === ids[0])?.status).toBe('closed')
  })
})

describe("the board's numbers", () => {
  it('count only the items passed on in the period, open and closed', async () => {
    // A far-future quarter, so no other test's items fall in it.
    const { from, to } = quarterOf(Date.UTC(2091, 10, 5) / 1000)
    const s = await store()
    await s.insert(item(ids[0]!, from + 10))
    await s.insert(item(ids[1]!, from + 20))
    await s.setStatus(ids[1]!, 'closed', LEAD.id, from + 30)
    expect(await boardNumbers(env.DB, from, to)).toEqual({
      from,
      to,
      passedOn: 2,
      open: 1,
      closed: 1,
    })
  })

  it('use calendar quarters in UK time, summer time included', () => {
    // 1 October starts in summer time (BST, UTC+1), so its midnight is 23:00 UTC the day before.
    expect(quarterOf(Date.UTC(2026, 11, 16, 14) / 1000)).toEqual({
      from: Date.UTC(2026, 8, 30, 23) / 1000,
      to: Date.UTC(2027, 0, 1) / 1000,
    })
    expect(quarterOf(Date.UTC(2027, 0, 1) / 1000).from).toBe(Date.UTC(2027, 0, 1) / 1000)
    // 00:30 on 1 July UK time is still 30 June in UTC, but it belongs to July to September.
    expect(quarterOf(Date.UTC(2027, 5, 30, 23, 30) / 1000)).toEqual({
      from: Date.UTC(2027, 5, 30, 23) / 1000,
      to: Date.UTC(2027, 8, 30, 23) / 1000,
    })
    // 1 April starts in summer time; the January quarter before it ends at 23:00 UTC on 31 March.
    expect(quarterOf(Date.UTC(2027, 1, 10) / 1000)).toEqual({
      from: Date.UTC(2027, 0, 1) / 1000,
      to: Date.UTC(2027, 2, 31, 23) / 1000,
    })
  })

  it('give a quarter whose last moment is still in its last month, in UK time', () => {
    const month = new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'Europe/London' })
    for (const [at, first, last] of [
      [Date.UTC(2027, 1, 10), 'January', 'March'],
      [Date.UTC(2027, 4, 10), 'April', 'June'],
      [Date.UTC(2027, 7, 10), 'July', 'September'],
      [Date.UTC(2027, 10, 10), 'October', 'December'],
    ] as const) {
      const { from, to } = quarterOf(at / 1000)
      expect(month.format(new Date(from * 1000))).toBe(first)
      expect(month.format(new Date((to - 1) * 1000))).toBe(last)
    }
  })
})
