import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types'
import {
  evaluate,
  firstStage,
  isDecision,
  localise,
  movesFrom,
  questionsOf,
  respondentAddress,
  withoutRespondent,
  type Answers,
  type DataClass,
  type Definition,
  type Evaluation,
  type Locale,
} from '../../shared/forms/engine'
import { ukToday } from '../../shared/dates'
import { hasFreeText } from '../../shared/forms/policy'
import { findPurpose } from '../../shared/privacy/purposes'
import type { P4Role } from '../../shared/privacy/roles'
import {
  auditLogDeleteAfter,
  deleteAfterEvent,
  deleteAfterReceipt,
  nowSeconds,
  retentionRule,
  type RetentionRule,
} from '../utils/retention'
import {
  closeRoundsStatement,
  deleteReviewsStatements,
  openRoundStatement,
  reviewAt,
  unlinkSecretStatements,
} from './reviews'
import { seal } from '../crypto/envelope'
import {
  addressIndex,
  addressPlace,
  answerPlace,
  openStored,
  openStoredOptional,
  reasonPlace,
  type SealedDb,
} from './sealing'
import { sameSignInIds, type StoredForm, type StoredVersion } from './store'

/**
 * Responses to the ADR-0011 forms: storing one, reading them, moving one through its stages,
 * and its retention. The engine decides what is kept; nothing the browser sent is stored without
 * going through `evaluate` first.
 */

/** Whether a form is taking responses at this moment. */
export function isOpen(form: StoredForm, now = nowSeconds()): boolean {
  if (form.status !== 'open' || form.liveVersion === null) return false
  if (form.opensAt !== null && now < form.opensAt) return false
  if (form.closesAt !== null && now >= form.closesAt) return false
  return form.responseCap === null || form.responseCount < form.responseCap
}

function ruleOf(version: StoredVersion): RetentionRule {
  const purpose = findPurpose(version.settings.purpose)
  if (!purpose) throw new Error('form_purpose_unknown')
  return retentionRule(purpose, version.settings.retentionMonths)
}

/**
 * The P3 event a response's keeping time counts from. It follows the version the response was
 * given on, not the form's current one, because recordEvent checks that version (Ezra, #182).
 */
export function retentionBaseOf(version: StoredVersion): RetentionRule['base'] {
  return ruleOf(version).base
}

/**
 * When a response is deleted if nothing else happens, set as it is stored: its purpose's period
 * (or the form's shorter one) from receipt, or from the form's closing date when the purpose
 * counts from the end of a round, as ADR-0010 did with the round's close.
 */
export function deleteAfterReceived(form: StoredForm, version: StoredVersion, at: number): number {
  return deleteAfterReceipt(ruleOf(version), at, form.closesAt ?? at)
}

/** The P3 events that restart a response's keeping time, each for the purposes that count from it. */
export const RETENTION_EVENTS = ['replied', 'outcome_told'] as const
export type RetentionEvent = (typeof RETENTION_EVENTS)[number]

export type EventResult = 'recorded' | 'not_found' | 'not_counted' | 'not_decided' | 'already_told'

/**
 * Records a reply sent, or the outcome told, and restarts the keeping time from it, as P3 counts
 * it (the founder's decision of 15 December 2026). Only the event the purpose names restarts the
 * clock: a say hello message from each reply, an application from when the outcome is told. A move
 * into a final stage does not restart it by itself. The outcome is told once, after a decision.
 */
export async function recordEvent(
  db: D1Database,
  version: StoredVersion,
  responseId: string,
  name: unknown,
  actor: string,
  now = nowSeconds(),
  /**
   * Statements that run in the same batch after the event is recorded, such as storing the reply
   * that was sent (#396), so the reply and the event are kept together or not at all.
   */
  extra: D1PreparedStatement[] = [],
): Promise<EventResult> {
  if (!RETENTION_EVENTS.includes(name as RetentionEvent)) return 'not_counted'
  const rule = ruleOf(version)
  if (rule.base !== name) return 'not_counted'
  const row = await db
    .prepare(
      `SELECT stage, decided_at, outcome_told_at FROM forms_responses WHERE id = ? AND version_id = ?`,
    )
    .bind(responseId, version.id)
    .first<{ stage: string; decided_at: number | null; outcome_told_at: number | null }>()
  if (!row) return 'not_found'
  const told = name === 'outcome_told'
  if (told && row.decided_at === null) return 'not_decided'
  if (told && row.outcome_told_at !== null) return 'already_told'
  // Two fixed statements, never one built from strings. The told guard is in the statement too,
  // so two clicks at once record it once.
  const update = told
    ? `UPDATE forms_responses SET outcome_told_at = ?, delete_after = ?
       WHERE id = ? AND outcome_told_at IS NULL AND decided_at IS NOT NULL`
    : `UPDATE forms_responses SET replied_at = ?, delete_after = ? WHERE id = ?`
  // A first reply adds one to the form's all-time count, which outlives the response (migration
  // 0030). It runs before the reply is recorded, so it sees `replied_at` still empty only once.
  const counted = told
    ? []
    : [
        db
          .prepare(
            `UPDATE forms_forms SET replied_count = replied_count + 1
             WHERE id = (SELECT form_id FROM forms_responses WHERE id = ? AND replied_at IS NULL)`,
          )
          .bind(responseId),
      ]
  const results = await db.batch([
    ...counted,
    db.prepare(update).bind(now, deleteAfterEvent(rule, now), responseId),
    db
      .prepare(
        `INSERT INTO forms_moves (id, response_id, transition, from_stage, to_stage, reason, actor, at)
         SELECT ?, ?, ?, ?, ?, NULL, ?, ? WHERE changes() = 1`,
      )
      .bind(crypto.randomUUID(), responseId, `@${name}`, row.stage, row.stage, actor, now),
    db
      .prepare(
        `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
         SELECT ?, ?, ?, ?, 'forms_responses', ?, ?
         WHERE EXISTS (SELECT 1 FROM forms_moves WHERE response_id = ? AND transition = ? AND at = ?)`,
      )
      .bind(
        crypto.randomUUID(),
        now,
        actor,
        told ? 'mark_outcome_told' : 'mark_replied',
        responseId,
        auditLogDeleteAfter(now),
        responseId,
        `@${name}`,
        now,
      ),
    ...extra,
    // Mail about the response is kept as long as the response is (12 months from the last reply
    // for say hello), so every message moves on with it (#396).
    db
      .prepare(
        `UPDATE mail_messages SET delete_after = (SELECT delete_after FROM forms_responses WHERE id = ?1)
         WHERE response_id = ?1 AND sent_at IS NOT NULL`,
      )
      .bind(responseId),
  ])
  const updated = results[counted.length]
  return (updated?.meta.changes ?? 0) === 1 ? 'recorded' : 'already_told'
}

/** Each kept answer with its question's data class, ready to store. A group is stored as one answer. */
function answerRows(
  def: Definition,
  answers: Answers,
): { id: string; cls: DataClass; value: string }[] {
  const classes = new Map<string, DataClass>()
  for (const { question, group } of questionsOf(def)) {
    if (group) {
      const rank = ['public', 'internal', 'personal', 'free-text', 'special'] as const
      const was = classes.get(group.id)
      // A group holds the most sensitive class of any question in it.
      if (!was || rank.indexOf(question.dataClass) > rank.indexOf(was))
        classes.set(group.id, question.dataClass)
    } else classes.set(question.id, question.dataClass)
  }
  return Object.entries(answers).flatMap(([id, value]) => {
    // An "Other" answer's text is held under `<question>:other` and has its question's class.
    const owner = id.endsWith(':other') ? id.slice(0, -':other'.length) : id
    const cls = classes.get(owner)
    if (cls === undefined || value === undefined || value === null) return []
    return [{ id, cls: owner === id ? cls : 'free-text', value: JSON.stringify(value) }]
  })
}

/** The most one stored answer may come to, as its column allows (`forms_answers.value`). */
export const ANSWER_MAX = 65_536
/** The longest reply address, as its column allows (`forms_responses.address`). */
export const ADDRESS_MAX = 254

/** Whether this form already holds a response with this id, so a retry is answered as sent. */
export async function hasSubmission(
  db: D1Database,
  formId: string,
  submissionId: string,
): Promise<boolean> {
  const row = await db
    .prepare(`SELECT 1 AS found FROM forms_responses WHERE submission_id = ? AND form_id = ?`)
    .bind(submissionId, formId)
    .first<{ found: number }>()
  return row !== null
}

export type StoreOutcome =
  | { result: 'stored' | 'duplicate' }
  | { result: 'refused' }
  | { result: 'ended'; ending: string }
  | { result: 'invalid'; issues: Evaluation['issues'] }
  | { result: 'full' }

/**
 * Checks the answers against the version they were given on, and stores what the engine kept:
 * the response, its answers and one more on the form's count, in one batch. The count's own
 * constraint refuses the one past the cap, so the last place is taken once.
 */
export async function storeResponse(
  sdb: SealedDb,
  form: StoredForm,
  version: StoredVersion,
  input: { submissionId: string; locale: Locale; answers: Answers },
  now = nowSeconds(),
): Promise<StoreOutcome> {
  const def = localise(version.definition, input.locale)
  const result = evaluate(def, input.answers, { today: ukToday(new Date(now * 1000)), guest: true })
  if (result.ending && !result.ending.submits) return { result: 'ended', ending: result.ending.id }
  if (!result.valid) return { result: 'invalid', issues: result.issues }

  const id = crypto.randomUUID()
  const address = respondentAddress(def, result.answers)
  const answers = answerRows(def, withoutRespondent(def, result.answers))
  // Answers the engine accepts but the columns could not hold are refused here as too long,
  // rather than failing in the database and being mistaken for a full form.
  const tooLong: Evaluation['issues'] = {}
  for (const a of answers)
    if (a.value.length > ANSWER_MAX)
      tooLong[a.id] = [{ rule: 'maxLength', params: { max: ANSWER_MAX } }]
  if (address !== null && address.length > ADDRESS_MAX)
    tooLong.respondent = [{ rule: 'maxLength', params: { max: ADDRESS_MAX } }]
  if (Object.keys(tooLong).length) return { result: 'invalid', issues: tooLong }
  // Sealed before anything is written, so a failure leaves nothing behind (ADR-0015).
  const { db, keys } = sdb
  const sealedAddress = address === null ? null : await seal(keys, addressPlace(id), address)
  const index = address === null ? null : await addressIndex(sdb, address)
  const sealedAnswers = await Promise.all(
    answers.map(async (a) => ({ ...a, value: await seal(keys, answerPlace(id, a.id), a.value) })),
  )
  const stmts = [
    db
      .prepare(
        `INSERT INTO forms_responses (id, submission_id, form_id, version_id, locale,
                                     address_ciphertext, address_index, stage, received_at, delete_after)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (submission_id) DO NOTHING`,
      )
      .bind(
        id,
        input.submissionId,
        form.id,
        version.id,
        input.locale,
        sealedAddress,
        index,
        firstStage(def).key,
        now,
        deleteAfterReceived(form, version, now),
      ),
    ...sealedAnswers.map((a) =>
      db
        .prepare(
          `INSERT INTO forms_answers (response_id, field_id, data_class, value)
           SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM forms_responses WHERE id = ?)`,
        )
        .bind(id, a.id, a.cls, a.value, id),
    ),
    db
      .prepare(
        `UPDATE forms_forms SET response_count = response_count + 1
         WHERE id = ? AND EXISTS (SELECT 1 FROM forms_responses WHERE id = ?)`,
      )
      .bind(form.id, id),
  ]
  // A form whose first stage asks for review opens a round for each response as it arrives.
  const first = firstStage(def).key
  if (reviewAt(def, first)) stmts.push(openRoundStatement(db, id, first, now))
  try {
    const [inserted] = await db.batch(stmts)
    return { result: (inserted?.meta.changes ?? 0) === 1 ? 'stored' : 'duplicate' }
  } catch (error) {
    if (!String(error).includes('CHECK constraint failed')) throw error
    // The cap's CHECK refuses the count, and with it the whole batch. Any other CHECK is not the
    // form being full, so it is answered as a fault, not passed off as a closed form.
    const counts = await db
      .prepare(`SELECT response_count, response_cap FROM forms_forms WHERE id = ?`)
      .bind(form.id)
      .first<{ response_count: number; response_cap: number | null }>()
    const full =
      counts !== null &&
      counts.response_cap !== null &&
      counts.response_count >= counts.response_cap
    return { result: full ? 'full' : 'refused' }
  }
}

export interface ResponseSummary {
  id: string
  stage: string
  receivedAt: number
  versionId: string
  locale: Locale
}

export interface ResponseDetail extends ResponseSummary {
  address: string | null
  answers: Record<string, unknown>
  moves: { transition: string; from: string; to: string; reason: string | null; at: number }[]
}

/** Whether a person may read a form's responses: they hold one of the roles its version names as readers. */
export function mayRead(version: StoredVersion, roles: readonly P4Role[]): boolean {
  return version.settings.readers.some((reader) => roles.includes(reader))
}

/** How many responses one page of the list holds. */
export const LIST_PAGE = 500

/** A row of the list: what the screen shows without opening the answers (#387). */
export interface ListedResponse extends ResponseSummary {
  /**
   * Its place among the form's responses kept now, oldest first, whatever the filter, so a row
   * keeps its number when the list is narrowed to one stage.
   */
  number: number
  /** When the deletion job removes it, in seconds. */
  deleteAfter: number
}

export interface ResponsePage {
  responses: ListedResponse[]
  /** How many responses the list holds now (at the filtered stage, if any), on every page. */
  total: number
  /** How many responses the form keeps at each stage, unfiltered, for the stage counts. */
  stages: Record<string, number>
  /** How many of them are newer than this page, so the page can number its rows. */
  newer: number
  /** The cursor for the next, older page, or `null` when this page reaches the oldest. */
  next: string | null
}

/** A list cursor: the receipt time and id of the last row shown. Anything else is no cursor. */
const CURSOR = /^(\d{1,12})\.([A-Za-z0-9-]{1,64})$/
const cursorOf = (r: { received_at: number; id: string }) => `${r.received_at}.${r.id}`
/** A stage key to filter by. Anything else is no filter. */
const STAGE_KEY = /^[A-Za-z0-9_-]{1,64}$/

/**
 * One page of a form's responses, newest first, `LIST_PAGE` at a time. A response past its
 * deletion date is left out, though the daily job has not deleted it yet (SRV-10, #226). Opening a
 * page is audited, naming the form, never a row. A cursor that isn't one gives the first page.
 */
export async function listResponses(
  db: D1Database,
  formId: string,
  actor: string,
  now = nowSeconds(),
  {
    before,
    stage: asked,
    limit = LIST_PAGE,
  }: { before?: unknown; stage?: unknown; limit?: number } = {},
): Promise<ResponsePage> {
  const cursor = typeof before === 'string' ? CURSOR.exec(before) : null
  const at = cursor ? Number(cursor[1]) : null
  const id = cursor ? cursor[2]! : null
  const stage = typeof asked === 'string' && STAGE_KEY.test(asked) ? asked : null
  // Rows newer than the cursor: received later, or at the same second with a larger id.
  const newerThan = `(received_at > ?2 OR (received_at = ?2 AND id >= ?3))`
  const kept = `form_id = ?1 AND delete_after > ?4 AND (?6 IS NULL OR stage = ?6)`
  const [, rows, counts, stages] = await db.batch([
    db
      .prepare(
        `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
         VALUES (?, ?, ?, 'view_form_responses', 'forms_forms', ?, ?)`,
      )
      .bind(crypto.randomUUID(), now, actor, formId, auditLogDeleteAfter(now)),
    db
      .prepare(
        // The number is the place among every response kept, at any stage, oldest first: one
        // window over the form's kept rows, then the filter and the page (Theo, #403).
        `SELECT id, stage, received_at, version_id, locale, delete_after, number FROM (
           SELECT id, stage, received_at, version_id, locale, delete_after,
             row_number() OVER (ORDER BY received_at, id) AS number
           FROM forms_responses WHERE form_id = ?1 AND delete_after > ?4
         )
         WHERE (?6 IS NULL OR stage = ?6) AND (?2 IS NULL OR NOT ${newerThan})
         ORDER BY received_at DESC, id DESC LIMIT ?5`,
      )
      .bind(formId, at, id, now, limit + 1, stage),
    db
      .prepare(
        `SELECT count(*) AS total, coalesce(sum(?2 IS NOT NULL AND ${newerThan}), 0) AS newer
         FROM forms_responses WHERE ${kept}`,
      )
      .bind(formId, at, id, now, null, stage),
    db
      .prepare(
        `SELECT stage, count(*) AS n FROM forms_responses
         WHERE form_id = ?1 AND delete_after > ?2 GROUP BY stage`,
      )
      .bind(formId, now),
  ])
  const found = (rows?.results ?? []) as {
    id: string
    stage: string
    received_at: number
    version_id: string
    locale: Locale
    delete_after: number
    number: number
  }[]
  const page = found.slice(0, limit)
  const count = (counts?.results?.[0] ?? { total: 0, newer: 0 }) as { total: number; newer: number }
  return {
    responses: page.map((r) => ({
      id: r.id,
      stage: r.stage,
      receivedAt: r.received_at,
      versionId: r.version_id,
      locale: r.locale,
      number: r.number,
      deleteAfter: r.delete_after,
    })),
    total: count.total,
    newer: count.newer,
    stages: Object.fromEntries(
      ((stages?.results ?? []) as { stage: string; n: number }[]).map((s) => [s.stage, s.n]),
    ),
    next: found.length > limit ? cursorOf(page[page.length - 1]!) : null,
  }
}

/** A response's reply address: sealed, or in clear if stored before migration 0016. */
function openAddress(
  sdb: SealedDb,
  responseId: string,
  row: { address: string | null; address_ciphertext: string | null },
): Promise<string | null> {
  if (row.address_ciphertext !== null)
    return openStored(sdb.keys, addressPlace(responseId), row.address_ciphertext)
  return Promise.resolve(row.address)
}

/**
 * A kept response's reply address, opened only to send it mail (#396), or null when it has none or
 * is past its deletion date. Never returned to a page.
 */
export async function responseAddress(
  sdb: SealedDb,
  responseId: string,
  now = nowSeconds(),
): Promise<string | null> {
  const row = await sdb.db
    .prepare(
      `SELECT address, address_ciphertext FROM forms_responses WHERE id = ? AND delete_after > ?`,
    )
    .bind(responseId, now)
    .first<{ address: string | null; address_ciphertext: string | null }>()
  return row ? openAddress(sdb, responseId, row) : null
}

/**
 * One response, with the audit entry written before anything is returned. A response past its
 * deletion date is not found, as if the daily job had already run (SRV-10, #226). `audit: false` is only
 * for the hand-over, which reads the row to encrypt it rather than to show it to anyone, and is
 * audited itself as `pass_to_safeguarding`; a `view_form_response` entry in the same second would
 * link the item's unlinkable id back to the response (Ezra, #264).
 */
export async function readResponse(
  sdb: SealedDb,
  formId: string,
  responseId: string,
  actor: string,
  now = nowSeconds(),
  { audit = true }: { audit?: boolean } = {},
): Promise<ResponseDetail | null> {
  const { db, keys } = sdb
  const row = await db
    .prepare(
      `SELECT id, stage, received_at, version_id, locale, address, address_ciphertext
       FROM forms_responses WHERE id = ? AND form_id = ? AND delete_after > ?`,
    )
    .bind(responseId, formId, now)
    .first<{
      id: string
      stage: string
      received_at: number
      version_id: string
      locale: Locale
      address: string | null
      address_ciphertext: string | null
    }>()
  if (!row) return null
  const results = await db.batch([
    ...(audit
      ? [
          db
            .prepare(
              `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
               VALUES (?, ?, ?, 'view_form_response', 'forms_responses', ?, ?)`,
            )
            .bind(crypto.randomUUID(), now, actor, responseId, auditLogDeleteAfter(now)),
        ]
      : []),
    db.prepare(`SELECT field_id, value FROM forms_answers WHERE response_id = ?`).bind(responseId),
    db
      .prepare(
        `SELECT id, transition, from_stage, to_stage, reason, at FROM forms_moves
         WHERE response_id = ? ORDER BY at`,
      )
      .bind(responseId),
  ])
  const [answers, moves] = audit ? results.slice(1) : results
  return {
    id: row.id,
    stage: row.stage,
    receivedAt: row.received_at,
    versionId: row.version_id,
    locale: row.locale,
    address: await openAddress(sdb, row.id, row),
    answers: Object.fromEntries(
      await Promise.all(
        ((answers?.results ?? []) as { field_id: string; value: string }[]).map(
          async (a) =>
            [
              a.field_id,
              JSON.parse(await openStored(keys, answerPlace(row.id, a.field_id), a.value)),
            ] as const,
        ),
      ),
    ) as Record<string, unknown>,
    moves: await Promise.all(
      (
        (moves?.results ?? []) as {
          id: string
          transition: string
          from_stage: string
          to_stage: string
          reason: string | null
          at: number
        }[]
      ).map(async (m) => ({
        transition: m.transition,
        from: m.from_stage,
        to: m.to_stage,
        reason: await openStoredOptional(keys, reasonPlace(m.id), m.reason),
        at: m.at,
      })),
    ),
  }
}

/** The most responses one export holds. A form with more says so, and the newest are exported. */
export const EXPORT_MAX = 5000

export interface ExportedResponse extends ResponseSummary {
  address: string | null
  answers: Record<string, unknown>
}

/**
 * Every response to a form, with its answers, for an export (ADR-0011 phase 3d). The audit entry,
 * naming the form and never a row, is written in the same batch before anything is read, so an
 * export that fails part-way is still recorded.
 */
/**
 * A response the person exporting has not declared a conflict of interest on, under any id they
 * sign in as (#340). Binds a JSON list of those ids.
 */
const NOT_CONFLICTED = `NOT EXISTS (SELECT 1 FROM forms_reviews AS c WHERE c.response_id = forms_responses.id
                        AND c.reviewer IN (SELECT value FROM json_each(?)) AND c.status = 'conflicted')`

export async function exportResponses(
  sdb: SealedDb,
  formId: string,
  actor: string,
  now = nowSeconds(),
): Promise<{ responses: ExportedResponse[]; complete: boolean }> {
  const { db, keys } = sdb
  const ids = JSON.stringify(await sameSignInIds(db, actor))
  const [, rows, answers] = await db.batch([
    db
      .prepare(
        `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
         VALUES (?, ?, ?, 'export_form_responses', 'forms_forms', ?, ?)`,
      )
      .bind(crypto.randomUUID(), now, actor, formId, auditLogDeleteAfter(now)),
    db
      .prepare(
        `SELECT id, stage, received_at, version_id, locale, address, address_ciphertext
         FROM forms_responses
         WHERE form_id = ? AND delete_after > ? AND ${NOT_CONFLICTED}
         ORDER BY received_at DESC, id LIMIT ?`,
      )
      .bind(formId, now, ids, EXPORT_MAX + 1),
    // Only the answers of the responses above: the same filter, order and limit (Theo, #195).
    db
      .prepare(
        `SELECT response_id, field_id, value FROM forms_answers
         WHERE response_id IN (
           SELECT id FROM forms_responses
           WHERE form_id = ? AND delete_after > ? AND ${NOT_CONFLICTED}
           ORDER BY received_at DESC, id LIMIT ?
         )`,
      )
      .bind(formId, now, ids, EXPORT_MAX),
  ])
  const found = (rows?.results ?? []) as {
    id: string
    stage: string
    received_at: number
    version_id: string
    locale: Locale
    address: string | null
    address_ciphertext: string | null
  }[]
  const byResponse = new Map<string, Record<string, unknown>>()
  for (const a of (answers?.results ?? []) as {
    response_id: string
    field_id: string
    value: string
  }[]) {
    const into = byResponse.get(a.response_id) ?? {}
    const plain = await openStored(keys, answerPlace(a.response_id, a.field_id), a.value)
    into[a.field_id] = JSON.parse(plain) as unknown
    byResponse.set(a.response_id, into)
  }
  return {
    complete: found.length <= EXPORT_MAX,
    responses: await Promise.all(
      found.slice(0, EXPORT_MAX).map(async (r) => ({
        id: r.id,
        stage: r.stage,
        receivedAt: r.received_at,
        versionId: r.version_id,
        locale: r.locale,
        address: await openAddress(sdb, r.id, r),
        answers: byResponse.get(r.id) ?? {},
      })),
    ),
  }
}

export type MoveResult =
  'moved' | 'not_found' | 'not_open' | 'reason_needed' | 'decide_needed' | 'move_needed' | 'changed'

/**
 * A staff move from the response's stage. A move to an approved or declined stage is a decision:
 * it needs `canDecide` and a reason, and records when it was decided. Any other move needs
 * `canMove`, so someone who may only decide records outcomes and nothing else. A move never changes the
 * deletion date: only the event the purpose counts from does (`recordEvent`).
 */
export async function moveResponse(
  sdb: SealedDb,
  version: StoredVersion,
  responseId: string,
  input: { transition: unknown; reason: unknown },
  actor: { id: string; canMove: boolean; canDecide: boolean },
  now = nowSeconds(),
): Promise<MoveResult> {
  const { db } = sdb
  const row = await db
    .prepare(`SELECT stage FROM forms_responses WHERE id = ? AND version_id = ?`)
    .bind(responseId, version.id)
    .first<{ stage: string }>()
  if (!row) return 'not_found'
  const move = movesFrom(version.definition, row.stage, 'staff').find(
    (t) => t.key === input.transition,
  )
  if (!move) return 'not_open'
  const decision = isDecision(version.definition, move)
  if (decision && !actor.canDecide) return 'decide_needed'
  if (!decision && !actor.canMove) return 'move_needed'
  const reason =
    typeof input.reason === 'string' && input.reason.trim()
      ? input.reason.trim().slice(0, 2000)
      : null
  if ((decision || move.needsReason) && reason === null) return 'reason_needed'
  const moveId = crypto.randomUUID()
  const sealedReason = reason === null ? null : await seal(sdb.keys, reasonPlace(moveId), reason)
  const [updated] = await db.batch([
    db
      .prepare(
        `UPDATE forms_responses SET stage = ?,
                decided_at = CASE WHEN ? AND outcome_told_at IS NULL THEN ? ELSE decided_at END
         WHERE id = ? AND stage = ?`,
      )
      .bind(move.to, decision ? 1 : 0, now, responseId, row.stage),
    db
      .prepare(
        `INSERT INTO forms_moves (id, response_id, transition, from_stage, to_stage, reason, actor, at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1`,
      )
      .bind(moveId, responseId, move.key, row.stage, move.to, sealedReason, actor.id, now),
    db
      .prepare(
        `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
         SELECT ?, ?, ?, 'move_form_response', 'forms_responses', ?, ?
         WHERE EXISTS (SELECT 1 FROM forms_moves WHERE id = ?)`,
      )
      .bind(crypto.randomUUID(), now, actor.id, responseId, auditLogDeleteAfter(now), moveId),
    // Leaving a stage ends its round, and unlinks a secret vote from who cast it; arriving in one
    // that asks for review opens another. The move row is written only if the update changed the
    // response, and everything after it needs that row, so of two identical moves at once only
    // the one that moved writes anything (SRV-13, #227).
    closeRoundsStatement(db, responseId, move.to, now, moveId),
    ...(reviewAt(version.definition, row.stage)?.secret
      ? unlinkSecretStatements(db, responseId, row.stage, now, moveId)
      : []),
    ...(reviewAt(version.definition, move.to)
      ? [openRoundStatement(db, responseId, move.to, now, moveId)]
      : []),
  ])
  return (updated?.meta.changes ?? 0) === 1 ? 'moved' : 'changed'
}

/** Deletes a response now, before its date, with its answers and moves. The audit names only its id. */
export async function deleteResponse(
  db: D1Database,
  formId: string,
  responseId: string,
  actor: string,
  now = nowSeconds(),
): Promise<boolean> {
  // Only a response that is there gets an audit entry, so a made-up id leaves no trace.
  const there = await db
    .prepare(`SELECT 1 FROM forms_responses WHERE id = ? AND form_id = ?`)
    .bind(responseId, formId)
    .first()
  if (!there) return false
  const [, , , , , removed] = await db.batch([
    // Answers, moves, reviews and mail first: D1 counts what a cascade removes in `changes`.
    db.prepare(`DELETE FROM mail_messages WHERE response_id = ?`).bind(responseId),
    db.prepare(`DELETE FROM forms_answers WHERE response_id = ?`).bind(responseId),
    db.prepare(`DELETE FROM forms_moves WHERE response_id = ?`).bind(responseId),
    ...deleteReviewsStatements(db, responseId),
    db.prepare(`DELETE FROM forms_responses WHERE id = ? AND form_id = ?`).bind(responseId, formId),
    db
      .prepare(
        `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
         SELECT ?, ?, ?, 'delete_form_response', 'forms_responses', ?, ?
         WHERE NOT EXISTS (SELECT 1 FROM forms_responses WHERE id = ?)
           AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'delete_form_response' AND target_id = ?)`,
      )
      .bind(
        crypto.randomUUID(),
        now,
        actor,
        responseId,
        auditLogDeleteAfter(now),
        responseId,
        responseId,
      ),
  ])
  return (removed?.meta.changes ?? 0) === 1
}

/**
 * What goes into the safeguarding store for a response: the form, the address and each answer
 * under its English label from the version it was given on, so the lead reads it as it was asked.
 */
export function handoverContent(
  form: StoredForm,
  version: StoredVersion,
  detail: Pick<ResponseDetail, 'address' | 'answers'>,
  reviewComments: readonly { reviewer: string; stage: string; comment: string }[] = [],
  mail: readonly { direction: 'out' | 'in'; at: number; text: string }[] = [],
): string {
  const labels = new Map(
    questionsOf(version.definition).map(({ question }) => [question.id, question.label]),
  )
  return JSON.stringify({
    form: form.slug,
    version: version.number,
    address: detail.address,
    answers: Object.keys(detail.answers)
      .sort()
      .map((id) => ({ question: labels.get(id) ?? id, answer: detail.answers[id] })),
    // Reviewers' comments are words about the person, so they go across too (Ezra, #196).
    ...(reviewComments.length ? { review_comments: reviewComments } : {}),
    // So do the replies we sent and any that came back: the lead needs to know what the person
    // was already told, and the general copy is deleted (Ezra, #411).
    ...(mail.length
      ? { mail: mail.map(({ direction, at, text }) => ({ direction, at, text })) }
      : {}),
  })
}

/**
 * What a single reviewer comment carries into the safeguarding store when it is passed across on
 * its own (SG6, Ezra on #196): the form and response it is about, who wrote it and the words.
 */
export function reviewCommentContent(
  form: StoredForm,
  responseId: string,
  comment: { reviewer: string; stage: string; comment: string },
): string {
  return JSON.stringify({
    form: form.slug,
    response: responseId,
    review_comment: { reviewer: comment.reviewer, stage: comment.stage, comment: comment.comment },
  })
}

/** Whether a form's responses can be passed to safeguarding: any with free text can (SG6). */
export const canHandOver = (version: StoredVersion) => hasFreeText(version.definition)
