import type { D1Database } from '@cloudflare/workers-types'
import { CASE_STATUSES, NOTE_MAX, type CaseStatus } from '../../shared/safeguarding/casework'
import { nowSeconds, safeguardingAuditDeleteAfter } from '../utils/retention'
import {
  decryptRecord,
  encryptRecord,
  itemIdFor,
  keyringFrom,
  type SafeguardingKeyring,
} from './crypto'

/**
 * The interim safeguarding store (#36), as the founder chose on #95: a table
 * in the main database holding only ciphertext, encrypted and decrypted here
 * in the Worker (./crypto.ts). It sits behind a small interface so the
 * hand-over and the acting lead's view (./view.ts, #93) never touch the
 * table or the key themselves.
 *
 * The rules every caller relies on: insert only, no delete; everything that
 * could identify someone is inside the ciphertext; every opening by a person
 * is audited before any text is returned; and nothing here ever logs
 * content.
 */

export { CASE_STATUSES, NOTE_MAX, type CaseStatus }

/** Where an item came from: the two ADR-0010 lists, or any ADR-0011 form (`form`). */
export type SourceForm = 'hello' | 'apply' | 'form'

export interface HandedOverItem {
  /**
   * The item's id: for hand-overs since #117, an HMAC of the row it came from (`idsFor`), so it
   * can't be matched to that row's audit entries. Items handed over before keep the row's id.
   */
  id: string
  sourceForm: SourceForm
  /** The submission as it was sent, as JSON text. */
  content: string
  receivedAt: number
  handedOverAt: number
  /**
   * Who passed it on (#117, plan 09.4), sealed inside the ciphertext so only the lead sees it.
   * Absent on items handed over before it was recorded.
   */
  handedOverBy?: { id: string; name: string }
}

/**
 * What the lead's list shows: the id and the hand-over time, which the database holds in clear,
 * and whether anyone has opened the item yet (from the `open_safeguarding_item` audit entries).
 */
export type HandedOverSummary = Pick<HandedOverItem, 'id' | 'handedOverAt'> & {
  opened: boolean
  /** Where the lead says it is up to; `new` until they set it. */
  status: CaseStatus
  /** When the lead last added a note, if ever. The note itself stays sealed. */
  lastNoteAt: number | null
}

/** One of the lead's notes on an item, sealed like the item, with who wrote it inside. */
export interface CaseNote {
  id: string
  text: string
  addedAt: number
  addedBy: { id: string; name: string }
}

/** An item as the lead opens it: the item, where it is up to, and the notes, oldest first. */
export type OpenedItem = HandedOverItem & { status: CaseStatus; notes: CaseNote[] }

/**
 * The board's numbers (SG6): counts only, of the items passed on in a period and where those
 * are up to now. Nothing else about them, so no key is needed and nothing identifies anyone.
 */
export interface BoardNumbers {
  from: number
  to: number
  passedOn: number
  open: number
  closed: number
}

export interface SafeguardingStore {
  /**
   * The ids an item from `source` (`<table>:<row id>`) may have: under the current key first, then
   * under the previous key during a rotation, so a hand-over retried across a rotation still
   * finds the copy it made.
   */
  idsFor(source: string): Promise<string[]>
  /** Encrypts and adds an item. Does nothing if an item with this id already exists. */
  insert(item: HandedOverItem): Promise<void>
  /** Decrypts the stored copy, so the hand-over can check it before deleting the original. */
  readBack(
    id: string,
  ): Promise<Pick<HandedOverItem, 'sourceForm' | 'content' | 'receivedAt' | 'handedOverBy'> | null>
  /** Ids, hand-over times and whether each was opened, newest first, for the lead's list (#93). */
  list(): Promise<HandedOverSummary[]>
  /**
   * One whole item for a person to read (#93). Writes the audit entry before
   * returning anything, so text never leaves without one. An item that can't be
   * decrypted throws `safeguarding_key_unknown` or `safeguarding_decrypt_failed`
   * and writes no entry; a failed entry throws `safeguarding_audit_failed`.
   */
  open(id: string, actor: string, now?: number): Promise<OpenedItem | null>
  /**
   * Sets where an item is up to, and audits it in the same batch. `false` if there is no such
   * item. Needs no decryption, but only the lead's view may call it.
   */
  setStatus(id: string, status: CaseStatus, actor: string, now?: number): Promise<boolean>
  /**
   * Seals and adds a note to an item, and audits it in the same batch, so a note is never stored
   * without its entry. `null` if there is no such item. Notes are never changed or deleted.
   */
  addNote(
    id: string,
    text: string,
    by: { id: string; name: string },
    now?: number,
  ): Promise<CaseNote | null>
}

/** The side of the store the admin hand-over may use: it writes and checks, never shows content. */
export type HandoverStore = Pick<SafeguardingStore, 'idsFor' | 'insert' | 'readBack'>

/** What is encrypted for each item. */
interface SealedFields {
  sourceForm: SourceForm
  receivedAt: number
  content: string
  handedOverBy?: { id: string; name: string }
}

interface ItemRow {
  key_version: number
  iv: ArrayBuffer | number[]
  ciphertext: ArrayBuffer | number[]
  handed_over_at: number
}

/** Where an item is up to: its status row, else `new`. */
const STATUS = `COALESCE(
  (SELECT status FROM safeguarding_status WHERE item_id = safeguarding_items.id), 'new'
)`

/** When the last note on an item was added, if any. */
const LAST_NOTE = `(
  SELECT MAX(added_at) FROM safeguarding_notes WHERE item_id = safeguarding_items.id
)`

/** What is sealed for each note. */
interface SealedNote {
  text: string
  by: { id: string; name: string }
}

interface NoteRow {
  id: string
  key_version: number
  iv: ArrayBuffer | number[]
  ciphertext: ArrayBuffer | number[]
  added_at: number
}

/**
 * The id a note's ciphertext is bound to: the item's id and the note's, so a note can't be moved
 * to another item, or passed off as an item (the table is bound in too, in ./crypto.ts).
 */
const noteBinding = (itemId: string, noteId: string) => `${itemId}:${noteId}`

/**
 * Whether anyone has opened an item: an `open_safeguarding_item` audit entry names it. Read from
 * the audit log, so nothing new about who read what is stored.
 */
const OPENED = `EXISTS (
  SELECT 1 FROM audit_log
  WHERE action = 'open_safeguarding_item' AND target_table = 'safeguarding_items'
    AND target_id = safeguarding_items.id
)`

// D1 returns a BLOB as an array of bytes.
const bytes = (value: ArrayBuffer | number[]) => new Uint8Array(value)

/** The encrypted store in the main database. Bound parameters only. */
export function encryptedStore(db: D1Database, keyring: SafeguardingKeyring): SafeguardingStore {
  async function read(id: string): Promise<HandedOverItem | null> {
    const row = await db
      .prepare(
        `SELECT key_version, iv, ciphertext, handed_over_at FROM safeguarding_items WHERE id = ?`,
      )
      .bind(id)
      .first<ItemRow>()
    if (row === null) return null
    const plaintext = await decryptRecord(keyring, id, {
      keyVersion: row.key_version,
      iv: bytes(row.iv),
      ciphertext: bytes(row.ciphertext),
    })
    const sealed = JSON.parse(plaintext) as SealedFields
    return { id, ...sealed, handedOverAt: row.handed_over_at }
  }

  async function exists(id: string): Promise<boolean> {
    const row = await db
      .prepare(`SELECT 1 AS found FROM safeguarding_items WHERE id = ?`)
      .bind(id)
      .first<{ found: number }>()
    return row !== null
  }

  async function notesOf(itemId: string): Promise<CaseNote[]> {
    const { results } = await db
      .prepare(
        `SELECT id, key_version, iv, ciphertext, added_at FROM safeguarding_notes
         WHERE item_id = ? ORDER BY added_at, id`,
      )
      .bind(itemId)
      .all<NoteRow>()
    return Promise.all(
      results.map(async (row) => {
        const plaintext = await decryptRecord(
          keyring,
          noteBinding(itemId, row.id),
          { keyVersion: row.key_version, iv: bytes(row.iv), ciphertext: bytes(row.ciphertext) },
          'safeguarding_notes',
        )
        const sealed = JSON.parse(plaintext) as SealedNote
        return { id: row.id, text: sealed.text, addedAt: row.added_at, addedBy: sealed.by }
      }),
    )
  }

  async function statusOf(itemId: string): Promise<CaseStatus> {
    const row = await db
      .prepare(`SELECT status FROM safeguarding_status WHERE item_id = ?`)
      .bind(itemId)
      .first<{ status: CaseStatus }>()
    return row?.status ?? 'new'
  }

  const auditInsert = (action: string, actor: string, id: string, now: number) =>
    db
      .prepare(
        `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
         VALUES (?, ?, ?, ?, 'safeguarding_items', ?, ?)`,
      )
      .bind(crypto.randomUUID(), now, actor, action, id, safeguardingAuditDeleteAfter(now))

  return {
    async idsFor(source) {
      const keys = [keyring.current, ...(keyring.previous ? [keyring.previous] : [])]
      return Promise.all(keys.map((key) => itemIdFor(key, source)))
    },
    async insert(item) {
      const sealed: SealedFields = {
        sourceForm: item.sourceForm,
        receivedAt: item.receivedAt,
        content: item.content,
        ...(item.handedOverBy ? { handedOverBy: item.handedOverBy } : {}),
      }
      const record = await encryptRecord(keyring, item.id, JSON.stringify(sealed))
      await db
        .prepare(
          `INSERT INTO safeguarding_items (id, key_version, iv, ciphertext, handed_over_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (id) DO NOTHING`,
        )
        .bind(item.id, record.keyVersion, record.iv, record.ciphertext, item.handedOverAt)
        .run()
    },
    async readBack(id) {
      const item = await read(id)
      return item === null
        ? null
        : {
            sourceForm: item.sourceForm,
            content: item.content,
            receivedAt: item.receivedAt,
            handedOverBy: item.handedOverBy,
          }
    },
    async list() {
      const { results } = await db
        .prepare(
          `SELECT id, handed_over_at, ${OPENED} AS opened, ${STATUS} AS status,
             ${LAST_NOTE} AS last_note_at
           FROM safeguarding_items ORDER BY handed_over_at DESC, id`,
        )
        .all<{
          id: string
          handed_over_at: number
          opened: number
          status: CaseStatus
          last_note_at: number | null
        }>()
      return results.map((row) => ({
        id: row.id,
        handedOverAt: row.handed_over_at,
        opened: row.opened === 1,
        status: row.status,
        lastNoteAt: row.last_note_at,
      }))
    },

    async open(id, actor, now = nowSeconds()) {
      // Decrypted in memory first, so an item that can't be read (a key missing after a
      // rotation) throws here, writes no entry and stays "not yet opened" (Ezra, #244). Nothing
      // leaves this function until the entry is written; if that write fails, nothing is shown.
      // The notes are decrypted before the entry too, for the same reason.
      const item = await read(id)
      if (item === null) return null
      const notes = await notesOf(id)
      const status = await statusOf(id)
      try {
        await auditInsert('open_safeguarding_item', actor, id, now).run()
      } catch {
        throw new Error('safeguarding_audit_failed')
      }
      return { ...item, status, notes }
    },

    async setStatus(id, status, actor, now = nowSeconds()) {
      if (!(await exists(id))) return false
      await db.batch([
        db
          .prepare(
            `INSERT INTO safeguarding_status (item_id, status, changed_at) VALUES (?, ?, ?)
             ON CONFLICT (item_id) DO UPDATE SET status = excluded.status,
               changed_at = excluded.changed_at`,
          )
          .bind(id, status, now),
        auditInsert('set_safeguarding_status', actor, id, now),
      ])
      return true
    },

    async addNote(id, text, by, now = nowSeconds()) {
      if (!(await exists(id))) return null
      const noteId = crypto.randomUUID()
      const sealed: SealedNote = { text, by: { id: by.id, name: by.name } }
      const record = await encryptRecord(
        keyring,
        noteBinding(id, noteId),
        JSON.stringify(sealed),
        'safeguarding_notes',
      )
      await db.batch([
        db
          .prepare(
            `INSERT INTO safeguarding_notes (id, item_id, key_version, iv, ciphertext, added_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .bind(noteId, id, record.keyVersion, record.iv, record.ciphertext, now),
        auditInsert('add_safeguarding_note', by.id, id, now),
      ])
      return { id: noteId, text, addedAt: now, addedBy: sealed.by }
    },
  }
}

/**
 * How many items nobody has opened yet, for the count the lead sees on the admin home (#93). Needs
 * no key, so the lead still learns that items are waiting when the key is missing or wrong.
 */
export async function unopenedCount(db: D1Database): Promise<number> {
  const row = await db
    .prepare(`SELECT COUNT(*) AS n FROM safeguarding_items WHERE NOT ${OPENED}`)
    .first<{ n: number }>()
  return row?.n ?? 0
}

/**
 * The board's numbers for the period [from, to): how many items were passed on, and how many of
 * those are still open or closed now. Counts only, read without the key.
 */
export async function boardNumbers(
  db: D1Database,
  from: number,
  to: number,
): Promise<BoardNumbers> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS passed_on,
         COALESCE(SUM(CASE WHEN ${STATUS} = 'closed' THEN 1 ELSE 0 END), 0) AS closed
       FROM safeguarding_items WHERE handed_over_at >= ? AND handed_over_at < ?`,
    )
    .bind(from, to)
    .first<{ passed_on: number; closed: number }>()
  const passedOn = row?.passed_on ?? 0
  const closed = row?.closed ?? 0
  return { from, to, passedOn, open: passedOn - closed, closed }
}

const UK = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London',
  year: 'numeric',
  month: 'numeric',
  hour: 'numeric',
  hourCycle: 'h23',
})
function ukParts(seconds: number) {
  const parts = Object.fromEntries(
    UK.formatToParts(new Date(seconds * 1000)).map((part) => [part.type, part.value]),
  )
  return { year: Number(parts.year), month: Number(parts.month) - 1, hour: Number(parts.hour) }
}
/** Midnight UK time on the first of a month (`month` may run past 11), in seconds. */
function ukMonthStart(year: number, month: number): number {
  const utcMidnight = Date.UTC(year, month, 1) / 1000
  // At UTC midnight UK time is either midnight (GMT) or 01:00 (BST).
  return utcMidnight - ukParts(utcMidnight).hour * 3600
}

/**
 * The calendar quarter that `now` falls in, in UK time (as the page shows it), as [from, to) in
 * seconds.
 */
export function quarterOf(now: number): { from: number; to: number } {
  const { year, month } = ukParts(now)
  const first = Math.floor(month / 3) * 3
  return { from: ukMonthStart(year, first), to: ukMonthStart(year, first + 3) }
}

interface StoreEnv {
  DB?: D1Database
  SAFEGUARDING_KEY?: string
  SAFEGUARDING_KEY_PREVIOUS?: string
}

/**
 * The store for this environment, or `null` if the database or a usable key
 * is missing, so the safeguarding routes refuse rather than store anything
 * in clear (Nadia's condition 3). The only place in the code that reads the
 * key secrets.
 */
export async function storeFromEnv(env: object | undefined): Promise<SafeguardingStore | null> {
  const { DB, SAFEGUARDING_KEY, SAFEGUARDING_KEY_PREVIOUS } = (env ?? {}) as StoreEnv
  if (!DB) return null
  const keyring = await keyringFrom(SAFEGUARDING_KEY, SAFEGUARDING_KEY_PREVIOUS)
  return keyring ? encryptedStore(DB, keyring) : null
}
