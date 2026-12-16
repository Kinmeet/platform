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
 * How long a claimed reply is kept if its send never finishes, in seconds. Confirming it moves its
 * date on to the response's; otherwise the daily job deletes it.
 */
export const CLAIM_SECONDS = 15 * 60

export type ReplyResult =
  | { result: 'sent'; id: string }
  | { result: 'no_address' }
  | { result: 'rate_limited' }
  | { result: 'send_failed'; code: string }
  | { result: Exclude<EventResult, 'recorded'> }

/**
 * Sends a reply and records it. The reply is sealed and its row claimed first, in one conditional
 * insert that also checks the person's hourly limit, so replies sent at the same moment can't all
 * get past it (Nadia, #411). Then it is sent, and only then does one batch mark the response
 * replied, move its deletion date on and write the audit entries. A failed send deletes the claimed
 * row, so nothing is kept. A send that worked but could not be recorded is reported as `not_found`
 * (the response was deleted meanwhile, taking the row with it), and logged as a code.
 *
 * `actorIds` are all the sign-in ids of the person sending (`sameSignInIds`), which the limit
 * counts across. The row's own deletion date is the response's, which the event then moves on.
 */
export async function sendHelloReply(
  sdb: SealedDb,
  sender: MailboxSender,
  input: {
    version: StoredVersion
    responseId: string
    actor: string
    actorIds?: readonly string[]
    text: string
  },
  now = nowSeconds(),
): Promise<ReplyResult> {
  const { db, keys } = sdb
  const to = await responseAddress(sdb, input.responseId, now)
  if (to === null) return { result: 'no_address' }
  const id = crypto.randomUUID()
  const body = await seal(keys, replyPlace(id), input.text)
  const claimed = await db
    .prepare(
      `INSERT INTO mail_messages (id, mailbox, direction, response_id, body, actor, provider_id, at, delete_after)
       SELECT ?1, 'hello', 'out', ?2, ?3, ?4, NULL, ?5, ?9
       FROM forms_responses
       WHERE id = ?2
         AND (SELECT count(*) FROM mail_messages
              WHERE direction = 'out' AND at > ?6
                AND actor IN (SELECT value FROM json_each(?7))) < ?8`,
    )
    .bind(
      id,
      input.responseId,
      body,
      input.actor,
      now,
      now - 60 * 60,
      JSON.stringify(input.actorIds ?? [input.actor]),
      REPLIES_PER_HOUR,
      now + CLAIM_SECONDS,
    )
    .run()
  if ((claimed.meta.changes ?? 0) !== 1) {
    const there = await db
      .prepare(`SELECT 1 FROM forms_responses WHERE id = ?`)
      .bind(input.responseId)
      .first()
    return { result: there ? 'rate_limited' : 'not_found' }
  }
  let providerId: string | null
  try {
    ;({ providerId } = await sender.send({ to, ...helloReplyEmail(input.text) }))
  } catch (error) {
    await db.prepare(`DELETE FROM mail_messages WHERE id = ?`).bind(id).run()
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
      // Confirmed: shown from now on, and kept as long as the response (the event's last step).
      db
        .prepare(`UPDATE mail_messages SET provider_id = ?, sent_at = ? WHERE id = ?`)
        .bind(providerId, now, id),
      db
        .prepare(
          `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
         VALUES (?, ?, ?, 'send_reply', 'forms_responses', ?, ?)`,
        )
        .bind(crypto.randomUUID(), now, input.actor, input.responseId, auditLogDeleteAfter(now)),
    ],
  )
  if (recorded !== 'recorded') {
    // Sent, but not recorded: the row goes too, so nothing is kept that the record doesn't explain.
    await db.prepare(`DELETE FROM mail_messages WHERE id = ?`).bind(id).run()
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
      `SELECT id, direction, body, actor, at FROM mail_messages
       WHERE response_id = ? AND sent_at IS NOT NULL ORDER BY at, id`,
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
