import { helloFields, previewOf } from '../../shared/forms/hello'
import { auditLogDeleteAfter, nowSeconds } from '../utils/retention'
import { answerPlace, openStored, type SealedDb } from './sealing'
import { publishedVersions, sameSignInIds } from './store'

/**
 * The say hello page (the founder's choice of 16 December 2026): how many messages are waiting
 * for a reply and how old the oldest is against the week we promise, how many we have ever
 * replied to, when the next ones are deleted, and one list of the messages with who sent each and
 * how it starts. The whole message, the reply address and the actions stay on the response's own
 * routes, which check and audit them again.
 */

export const HELLO_SHOWS = ['waiting', 'replied', 'all'] as const
export type HelloShow = (typeof HELLO_SHOWS)[number]

/** How many messages one list holds. A busier list says there are more. */
export const HELLO_PAGE = 200
/** How far ahead "due for deletion soon" looks. */
export const SOON_DAYS = 30

export interface HelloMessage {
  id: string
  /** What they asked to be called, or `null` if this version had no such question. */
  callName: string | null
  /** The start of the message, on one line. */
  preview: string | null
  receivedAt: number
  repliedAt: number | null
  deleteAfter: number
}

export interface HelloOverview {
  /** Kept messages with no reply yet. */
  waiting: number
  /** Kept messages, replied or not. */
  kept: number
  /** Every message ever replied to, counting those deleted since (migration 0030). */
  repliedTotal: number
  /** When the oldest waiting message arrived, or `null` when nobody is waiting. */
  oldestWaiting: number | null
  /** The next deletion date, and how many messages are due within `SOON_DAYS`. */
  nextDeletion: { at: number; soon: number } | null
  show: HelloShow
  messages: HelloMessage[]
  /** Whether the list stopped at `HELLO_PAGE`. */
  more: boolean
}

const showOf = (value: unknown): HelloShow =>
  HELLO_SHOWS.includes(value as HelloShow) ? (value as HelloShow) : 'waiting'

/**
 * The say hello overview for one form. Messages past their deletion date are left out, as the
 * response list leaves them out (SRV-10, #226). Opening it is audited as `view_say_hello` (migration 0030),
 * naming the form and never a row, before anything is read. Only the two answers the list shows
 * are opened; the address is not.
 */
export async function helloOverview(
  sdb: SealedDb,
  formId: string,
  actor: string,
  { show: asked, now = nowSeconds() }: { show?: unknown; now?: number } = {},
): Promise<HelloOverview> {
  const { db, keys } = sdb
  const show = showOf(asked)
  const soon = now + SOON_DAYS * 24 * 60 * 60
  // Someone who declared a conflict of interest on a message, under any id they sign in as, may
  // not open it (#173, #340), so its name and start are not listed for them either (Nadia, #397).
  const ids = JSON.stringify(await sameSignInIds(db, actor))
  const [, counts, form, rows] = await db.batch([
    db
      .prepare(
        `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
         VALUES (?, ?, ?, 'view_say_hello', 'forms_forms', ?, ?)`,
      )
      .bind(crypto.randomUUID(), now, actor, formId, auditLogDeleteAfter(now)),
    db
      .prepare(
        `SELECT count(*) AS kept,
                coalesce(sum(replied_at IS NULL), 0) AS waiting,
                min(CASE WHEN replied_at IS NULL THEN received_at END) AS oldest,
                min(delete_after) AS next_at,
                coalesce(sum(delete_after <= ?3), 0) AS soon
         FROM forms_responses WHERE form_id = ?1 AND delete_after > ?2`,
      )
      .bind(formId, now, soon),
    db.prepare(`SELECT replied_count FROM forms_forms WHERE id = ?`).bind(formId),
    // Waiting oldest first, as they should be answered; replied by the latest reply; all newest
    // first. Fixed SQL with the choice bound, never built from strings.
    db
      .prepare(
        `SELECT id, version_id, received_at, replied_at, delete_after FROM forms_responses
         WHERE form_id = ?1 AND delete_after > ?2
           AND (?3 = 'all' OR (?3 = 'waiting') = (replied_at IS NULL))
           AND NOT EXISTS (SELECT 1 FROM forms_reviews AS c WHERE c.response_id = forms_responses.id
                           AND c.reviewer IN (SELECT value FROM json_each(?5))
                           AND c.status = 'conflicted')
         ORDER BY CASE ?3 WHEN 'waiting' THEN received_at
                          WHEN 'replied' THEN -replied_at
                          ELSE -received_at END, id
         LIMIT ?4`,
      )
      .bind(formId, now, show, HELLO_PAGE + 1, ids),
  ])
  const count = (counts?.results?.[0] ?? {}) as {
    kept?: number
    waiting?: number
    oldest?: number | null
    next_at?: number | null
    soon?: number
  }
  const total = ((form?.results?.[0] ?? {}) as { replied_count?: number }).replied_count ?? 0
  const found = (rows?.results ?? []) as {
    id: string
    version_id: string
    received_at: number
    replied_at: number | null
    delete_after: number
  }[]
  const page = found.slice(0, HELLO_PAGE)

  const fields = new Map(
    (await publishedVersions(db, formId)).map((v) => [v.id, helloFields(v.definition)]),
  )
  const wanted = page.flatMap((r) => {
    const f = fields.get(r.version_id)
    return [f?.name, f?.message].filter((id): id is string => !!id).map((field) => [r.id, field])
  })
  const opened = new Map<string, unknown>()
  if (wanted.length) {
    const { results } = await db
      .prepare(
        `SELECT a.response_id, a.field_id, a.value FROM forms_answers a
         JOIN json_each(?) w ON json_extract(w.value, '$[0]') = a.response_id
                            AND json_extract(w.value, '$[1]') = a.field_id`,
      )
      .bind(JSON.stringify(wanted))
      .all<{ response_id: string; field_id: string; value: string }>()
    await Promise.all(
      results.map(async (a) => {
        const plain = await openStored(keys, answerPlace(a.response_id, a.field_id), a.value)
        opened.set(`${a.response_id}/${a.field_id}`, JSON.parse(plain))
      }),
    )
  }

  return {
    waiting: count.waiting ?? 0,
    kept: count.kept ?? 0,
    repliedTotal: total,
    oldestWaiting: count.oldest ?? null,
    nextDeletion:
      count.next_at === null || count.next_at === undefined
        ? null
        : { at: count.next_at, soon: count.soon ?? 0 },
    show,
    messages: page.map((r) => {
      const f = fields.get(r.version_id)
      const name = f?.name ? opened.get(`${r.id}/${f.name}`) : undefined
      return {
        id: r.id,
        callName: typeof name === 'string' && name.trim() ? name.trim() : null,
        preview: f?.message ? previewOf(opened.get(`${r.id}/${f.message}`)) : null,
        receivedAt: r.received_at,
        repliedAt: r.replied_at,
        deleteAfter: r.delete_after,
      }
    }),
    more: found.length > HELLO_PAGE,
  }
}
