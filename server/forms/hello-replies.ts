import type { D1Database } from '@cloudflare/workers-types'
import messages from '../../i18n/locales/en-GB.json'
import { seal } from '../crypto/envelope'
import { sendFailureCode, type MailboxSender } from '../mail/outbound'
import { auditLogDeleteAfter, nowSeconds } from '../utils/retention'
import { recordEvent, responseAddress, type EventResult } from './responses'
import { mailPlace, openStored, type SealedDb } from './sealing'
import type { StoredVersion } from './store'

/**
 * Replying to a say hello message from hello@ (ADR-0021, #396). The founder decided on
 * 16 December 2026 that the platform sends the reply and keeps its text, so the whole conversation
 * is in one place. The text is sealed at `mail_messages:<id>:body` before anything is sent, and
 * kept as long as the response is (12 months from the last reply), then deleted with it.
 */

/** The longest reply, in characters. */
export const REPLY_MAX = 10_000

/** Where a reply's text is sealed. */
export const replyPlace = mailPlace

/**
 * The reply as it will be sent, or null when it can't be: not text, empty, too long, or holding a
 * control character other than a line break or tab. Line endings become `\n`.
 */
export function cleanReply(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.replace(/\r\n?/g, '\n').trim()
  if (text.length === 0 || text.length > REPLY_MAX) return null
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(text)) return null
  return text
}

/** The email for a reply: our text as we wrote it, then the fixed footer. Plain text only. */
export function helloReplyEmail(text: string): { subject: string; text: string } {
  const copy = messages.email.helloReply
  return { subject: copy.subject, text: `${text}\n\n--\n${copy.footer}` }
}

/** How many replies one person may send from the page in an hour (Nadia, #411). */
export const REPLIES_PER_HOUR = 30

/**
 * Whether the person, under any of their sign-in ids, has already sent `REPLIES_PER_HOUR` replies
 * in the last hour. Counted from the stored replies, so a deleted message stops counting.
 */
export async function overReplyLimit(
  db: D1Database,
  actorIds: readonly string[],
  now = nowSeconds(),
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT count(*) AS n FROM mail_messages
       WHERE direction = 'out' AND at > ? AND actor IN (SELECT value FROM json_each(?))`,
    )
    .bind(now - 60 * 60, JSON.stringify(actorIds))
    .first<{ n: number }>()
  return (row?.n ?? 0) >= REPLIES_PER_HOUR
}

export type ReplyResult =
  | { result: 'sent'; id: string }
  | { result: 'no_address' }
  | { result: 'send_failed'; code: string }
  | { result: Exclude<EventResult, 'recorded'> }

/**
 * Sends a reply and records it: the message is sealed, sent, then stored in the same batch that
 * marks the response replied, moves its deletion date on and writes the audit entry. A failed send
 * stores nothing. A send that worked but could not be stored is reported as `not_found` (the
 * response was deleted meanwhile), and logged as a code.
 */
export async function sendHelloReply(
  sdb: SealedDb,
  sender: MailboxSender,
  input: { version: StoredVersion; responseId: string; actor: string; text: string },
  now = nowSeconds(),
): Promise<ReplyResult> {
  const { db, keys } = sdb
  const to = await responseAddress(sdb, input.responseId, now)
  if (to === null) return { result: 'no_address' }
  const id = crypto.randomUUID()
  const body = await seal(keys, replyPlace(id), input.text)
  let providerId: string | null
  try {
    ;({ providerId } = await sender.send({ to, ...helloReplyEmail(input.text) }))
  } catch (error) {
    return { result: 'send_failed', code: sendFailureCode(error) }
  }
  const recorded = await recordEvent(
    db,
    input.version,
    input.responseId,
    'replied',
    input.actor,
    now,
    [
      // Its deletion date is the response's, which the event has just moved on.
      db
        .prepare(
          `INSERT INTO mail_messages (id, mailbox, direction, response_id, body, actor, provider_id, at, delete_after)
         SELECT ?1, 'hello', 'out', ?2, ?3, ?4, ?5, ?6, delete_after
         FROM forms_responses WHERE id = ?2`,
        )
        .bind(id, input.responseId, body, input.actor, providerId, now),
      db
        .prepare(
          `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
         VALUES (?, ?, ?, 'send_reply', 'forms_responses', ?, ?)`,
        )
        .bind(crypto.randomUUID(), now, input.actor, input.responseId, auditLogDeleteAfter(now)),
    ],
  )
  if (recorded !== 'recorded') {
    console.error(JSON.stringify({ code: 'reply_sent_not_recorded', result: recorded }))
    return { result: recorded }
  }
  return { result: 'sent', id }
}

export interface MailItem {
  id: string
  direction: 'out' | 'in'
  text: string
  at: number
  /** Whether the person reading sent it, under any of their sign-in ids. */
  byYou: boolean
}

/** The mail kept about a response, oldest first, opened for someone already allowed to read it. */
export async function mailOf(
  sdb: SealedDb,
  responseId: string,
  readerIds: readonly string[],
): Promise<MailItem[]> {
  const { results } = await sdb.db
    .prepare(
      `SELECT id, direction, body, actor, at FROM mail_messages WHERE response_id = ? ORDER BY at, id`,
    )
    .bind(responseId)
    .all<{ id: string; direction: 'out' | 'in'; body: string; actor: string | null; at: number }>()
  return Promise.all(
    results.map(async (m) => ({
      id: m.id,
      direction: m.direction,
      text: await openStored(sdb.keys, replyPlace(m.id), m.body),
      at: m.at,
      byYou: m.actor !== null && readerIds.includes(m.actor),
    })),
  )
}
