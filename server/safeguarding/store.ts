import type { D1Database } from '@cloudflare/workers-types'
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
export type HandedOverSummary = Pick<HandedOverItem, 'id' | 'handedOverAt'> & { opened: boolean }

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
  open(id: string, actor: string, now?: number): Promise<HandedOverItem | null>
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
          `SELECT id, handed_over_at, ${OPENED} AS opened
           FROM safeguarding_items ORDER BY handed_over_at DESC, id`,
        )
        .all<{ id: string; handed_over_at: number; opened: number }>()
      return results.map((row) => ({
        id: row.id,
        handedOverAt: row.handed_over_at,
        opened: row.opened === 1,
      }))
    },

    async open(id, actor, now = nowSeconds()) {
      // Decrypted in memory first, so an item that can't be read (a key missing after a
      // rotation) throws here, writes no entry and stays "not yet opened" (Ezra, #244). Nothing
      // leaves this function until the entry is written; if that write fails, nothing is shown.
      const item = await read(id)
      if (item === null) return null
      try {
        await db
          .prepare(
            `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
             VALUES (?, ?, ?, 'open_safeguarding_item', 'safeguarding_items', ?, ?)`,
          )
          .bind(crypto.randomUUID(), now, actor, id, safeguardingAuditDeleteAfter(now))
          .run()
      } catch {
        throw new Error('safeguarding_audit_failed')
      }
      return item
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
