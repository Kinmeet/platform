import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types'
import {
  VOTES,
  stageOf,
  summarise,
  tally,
  validScores,
  type Definition,
  type Review,
  type Vote,
} from '../../shared/forms/engine'
import type { Permission } from '../../shared/auth/permissions'
import type { RoundView } from '../../shared/forms/reviews'
import type { P4Role } from '../../shared/privacy/roles'
import { auditLogDeleteAfter, nowSeconds } from '../utils/retention'
import { seal } from '../crypto/envelope'
import { mayRead } from './responses'
import { openStored, openStoredOptional, reviewPlace, type SealedDb } from './sealing'
import {
  listForms,
  publishedVersions,
  sameSignInIds,
  usableLiveVersion,
  type StoredForm,
  type StoredVersion,
} from './store'

/**
 * Reviewing responses with scores or a vote (ADR-0011 phase 3d, #173).
 *
 * A stage of the kind `in_review` may ask for review. Each time a response arrives in it a round
 * opens; it closes when the response moves on. The holders of the stage's reviewer role mark it or
 * vote on it, each on their own: until somebody who may decide releases the round (or the stage
 * reviews in the open), a reviewer sees only their own review and how many are in. A reviewer who
 * declares a conflict of interest loses what they wrote, and from then on is refused the response.
 *
 * Kinmeet has no list of people, only roles from Kinmeet mail, so nobody is assigned up front: a
 * review is written when a reviewer hands it in, and the queue is worked out from their roles.
 */

/** The most a reviewer may write as a comment. */
export const COMMENT_MAX = 2000

/** Who is looking, as far as reviews go. */
export interface Viewer {
  id: string
  name: string
  roles: readonly P4Role[]
  permissions: ReadonlySet<Permission>
}

export interface RoundRow {
  id: string
  stage: string
  openedAt: number
  releasedAt: number | null
  closedAt: number | null
}

interface ReviewRow {
  id: string
  reviewer: string
  reviewer_name: string
  status: 'submitted' | 'conflicted'
  vote: Vote | null
  scores: string | null
  comment: string | null
  at: number
}

/** The review a stage asks for, if any. */
export const reviewAt = (def: Definition, stage: string | null | undefined): Review | undefined => {
  const s = stageOf(def, stage)
  return s?.kind === 'in_review' ? s.review : undefined
}

/**
 * Whether this person reviews at a stage: they hold its reviewer role and may read responses.
 * Named people are refused by the purpose policy, as there is nobody to name (`reviewer-people`).
 */
export const reviews = (viewer: Pick<Viewer, 'roles' | 'permissions'>, review: Review): boolean =>
  !!review.reviewers.role &&
  viewer.roles.includes(review.reviewers.role as P4Role) &&
  viewer.permissions.has('submissions.read')

/** Whether this person may release a round and see who voted which way: they may decide. */
export const decides = (viewer: Pick<Viewer, 'permissions'>): boolean =>
  viewer.permissions.has('submissions.decide')

/**
 * Opens a round as a response arrives in a stage that asks for review. Goes in the same batch as
 * the change that brings it there, and only takes effect if the response is now in that stage.
 */
export function openRoundStatement(
  db: D1Database,
  responseId: string,
  stage: string,
  now: number,
  moveId?: string,
): D1PreparedStatement {
  const statement = db.prepare(
    `INSERT INTO forms_review_rounds (id, response_id, stage, opened_at)
     SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM forms_responses WHERE id = ? AND stage = ?)` +
      (moveId ? MOVED : ''),
  )
  const binds = [crypto.randomUUID(), responseId, stage, now, responseId, stage]
  return moveId ? statement.bind(...binds, moveId) : statement.bind(...binds)
}

/**
 * The guard a move adds to each statement after its update, with the move's id bound last: the
 * move's own row exists, which it does only if this batch's update changed the response. Two
 * identical moves at once both see the new stage, so the stage alone is not enough (SRV-13, #227).
 */
const MOVED = ` AND EXISTS (SELECT 1 FROM forms_moves WHERE id = ?)`

/**
 * Closes any round a response has open, as it moves to `to`. What was written stays for the record.
 * Unlike the round-open and unlink statements, `moveId` is required: a move is its only caller, and
 * a late identical move must close nothing.
 */
export function closeRoundsStatement(
  db: D1Database,
  responseId: string,
  to: string,
  now: number,
  moveId: string,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE forms_review_rounds SET closed_at = ?
       WHERE response_id = ? AND closed_at IS NULL
         AND EXISTS (SELECT 1 FROM forms_responses WHERE id = ? AND stage = ?)` + MOVED,
    )
    .bind(now, responseId, responseId, to, moveId)
}

/** Deletes a response's rounds and reviews, before the response itself goes. */
export function deleteReviewsStatements(db: D1Database, responseId: string): D1PreparedStatement[] {
  return [
    db.prepare('DELETE FROM forms_reviews WHERE response_id = ?').bind(responseId),
    db.prepare('DELETE FROM forms_review_rounds WHERE response_id = ?').bind(responseId),
  ]
}

/**
 * Unlinks a secret vote from the people who cast it, once its round is released or closed (Nadia,
 * #196). Each vote is written again as a new row, in a random order, and the original deleted: the
 * new row keeps the vote but has a new random id, a random token for its reviewer, `-` for their
 * name (stored as `p0.-`, the mark for text in clear, since there is nothing to seal; ADR-0015) and the time of the release or move, so neither its fields nor its place in the table
 * (SQLite's rowid follows the order people handed in) can be joined to the audit entry written when
 * it was cast. Goes in the same batch as the release or the move, after it, and only touches rounds
 * that are released or closed by then. Declared conflicts keep their reviewer, so they are still
 * refused the response. Until then the server knows who voted which way; nobody is shown it.
 */
export function unlinkSecretStatements(
  db: D1Database,
  responseId: string,
  stage: string,
  now: number,
  moveId?: string,
): D1PreparedStatement[] {
  const ended =
    `response_id = ? AND status = 'submitted' AND reviewer NOT LIKE 'secret:%'
         AND round_id IN (SELECT id FROM forms_review_rounds WHERE response_id = ? AND stage = ?
                          AND (released_at IS NOT NULL OR closed_at IS NOT NULL))` +
    (moveId ? MOVED : '')
  const guard = moveId ? [moveId] : []
  return [
    // The random order matters: without it the rows would come back in index order (by reviewer)
    // and their new rowids would follow it. Marks are kept as well as votes, so a secret round in
    // either mode still satisfies the table's checks (Kit, Theo, #196).
    db
      .prepare(
        `INSERT INTO forms_reviews (id, round_id, response_id, reviewer, reviewer_name, status, vote, scores, comment, at)
         SELECT lower(hex(randomblob(16))), round_id, response_id,
                'secret:' || lower(hex(randomblob(16))), 'p0.-', 'submitted', vote, scores, NULL, ?
         FROM forms_reviews WHERE ${ended} ORDER BY random()`,
      )
      .bind(now, responseId, responseId, stage, ...guard),
    db
      .prepare(`DELETE FROM forms_reviews WHERE ${ended}`)
      .bind(responseId, responseId, stage, ...guard),
  ]
}

/**
 * Whether this person has declared a conflict of interest on a response, in any round, under any id
 * they sign in as: one person can be `mail:<sub>` and `person:<id>` while sign-in moves to the
 * platform (#280, #282), and switching must not get them past the refusal (#340).
 */
export async function isConflicted(
  db: D1Database,
  responseId: string,
  viewerId: string,
  ids?: readonly string[],
): Promise<boolean> {
  ids ??= await sameSignInIds(db, viewerId)
  const row = await db
    .prepare(
      `SELECT 1 AS yes FROM forms_reviews WHERE response_id = ? AND status = 'conflicted'
       AND reviewer IN (SELECT value FROM json_each(?)) LIMIT 1`,
    )
    .bind(responseId, JSON.stringify(ids))
    .first<{ yes: number }>()
  return row !== null
}

/**
 * Guards on the review write itself, so two requests from one person's two sign-ins at once can't
 * both pass the checks above and write two rows (Nadia, #359). D1 runs one statement at a time, so
 * each guard holds at the moment of the write. Bind: round id, the JSON list of the person's ids,
 * and the id being written under.
 */
const NO_OTHER_ID = `NOT EXISTS (SELECT 1 FROM forms_reviews AS o WHERE o.round_id = ?
                       AND o.reviewer IN (SELECT value FROM json_each(?)) AND o.reviewer <> ?)`
/** No conflict declared on the response under any of the person's ids. Bind: response id, ids. */
const NOT_CONFLICTED_AS = `NOT EXISTS (SELECT 1 FROM forms_reviews AS c WHERE c.response_id = ?
                       AND c.reviewer IN (SELECT value FROM json_each(?)) AND c.status = 'conflicted')`

/**
 * The reviewer id this person's review in a round is kept under: the one they already wrote it as,
 * under any id they sign in as, or this session's. So a person has one review per round, whichever
 * way they signed in (#340).
 */
async function reviewerIdIn(
  db: D1Database,
  roundId: string,
  viewerId: string,
  ids: readonly string[],
): Promise<string> {
  if (ids.length === 1) return viewerId
  const row = await db
    .prepare(
      `SELECT reviewer FROM forms_reviews WHERE round_id = ?
       AND reviewer IN (SELECT value FROM json_each(?)) LIMIT 1`,
    )
    .bind(roundId, JSON.stringify(ids))
    .first<{ reviewer: string }>()
  return row?.reviewer ?? viewerId
}

/** A response's latest round: the open one, or the last to close. */
export async function latestRound(db: D1Database, responseId: string): Promise<RoundRow | null> {
  const row = await db
    .prepare(
      `SELECT id, stage, opened_at, released_at, closed_at FROM forms_review_rounds
       WHERE response_id = ? ORDER BY closed_at IS NULL DESC, opened_at DESC, id DESC LIMIT 1`,
    )
    .bind(responseId)
    .first<{
      id: string
      stage: string
      opened_at: number
      released_at: number | null
      closed_at: number | null
    }>()
  return row
    ? {
        id: row.id,
        stage: row.stage,
        openedAt: row.opened_at,
        releasedAt: row.released_at,
        closedAt: row.closed_at,
      }
    : null
}

const parseScores = (text: string | null): Record<string, number> =>
  text ? (JSON.parse(text) as Record<string, number>) : {}

/**
 * What this person may see of a response's latest round. Before release (unless the stage reviews
 * in the open) only how many reviews are in, and their own. After it, reviewers and those who may
 * decide see the result. Who said what: for scores, to the same people; for a vote, only to those
 * who may decide, and to nobody when the vote is secret. A reader who is neither sees the counts.
 */
export async function roundView(
  sdb: SealedDb,
  def: Definition,
  responseId: string,
  viewer: Viewer,
): Promise<RoundView | null> {
  const { db, keys } = sdb
  const round = await latestRound(db, responseId)
  const review = round ? reviewAt(def, round.stage) : undefined
  if (!round || !review) return null
  const stored = await db
    .prepare(
      `SELECT id, reviewer, reviewer_name, status, vote, scores, comment, at FROM forms_reviews
       WHERE round_id = ?`,
    )
    .bind(round.id)
    .all<ReviewRow & { id: string }>()
  // Names and comments are sealed (ADR-0015), so the order by name is made after opening them.
  const results = (
    await Promise.all(
      stored.results.map(async (r) => ({
        ...r,
        reviewer_name: await openStored(
          keys,
          reviewPlace(round.id, r.reviewer, 'reviewer_name'),
          r.reviewer_name,
        ),
        comment: await openStoredOptional(
          keys,
          reviewPlace(round.id, r.reviewer, 'comment'),
          r.comment,
        ),
      })),
    )
  ).sort((a, b) =>
    a.reviewer_name === b.reviewer_name
      ? a.id.localeCompare(b.id)
      : a.reviewer_name < b.reviewer_name
        ? -1
        : 1,
  )
  const done = results.filter((r) => r.status === 'submitted')
  const reviewer = reviews(viewer, review)
  const decider = decides(viewer)
  const shown = (reviewer || decider) && (round.releasedAt !== null || !!review.open)
  const named = shown && (review.mode === 'scores' || (decider && !review.secret))
  const marks = done.map((r) => parseScores(r.scores))
  // Their own review, under whichever id they wrote it as (#340).
  const ids = await sameSignInIds(db, viewer.id)
  const own = results.find((r) => ids.includes(r.reviewer))
  const quorum = review.mode === 'vote' ? (review.quorum ?? 1) : null
  return {
    stageKey: round.stage,
    stage: stageOf(def, round.stage)?.name ?? round.stage,
    mode: review.mode,
    open: round.closedAt === null,
    released: round.releasedAt !== null,
    inTheOpen: !!review.open,
    secret: !!review.secret,
    submitted: done.length,
    conflicted: results.length - done.length,
    quorum,
    quorate: done.length >= (quorum ?? 1),
    reviewer,
    decider,
    handOver: viewer.permissions.has('safeguarding.hand_over'),
    mine: own
      ? {
          id: own.id,
          status: own.status,
          vote: own.vote,
          scores: parseScores(own.scores),
          comment: own.comment ?? '',
          at: own.at,
        }
      : null,
    tally:
      shown && review.mode === 'vote'
        ? tally(
            review,
            done.map((r) => r.vote!),
          )
        : null,
    summary: shown && review.mode === 'scores' ? summarise(review.criteria ?? [], marks) : null,
    reviews: named
      ? done.map((r, i) => ({
          id: r.id,
          name: r.reviewer_name,
          vote: r.vote,
          scores: marks[i]!,
          comment: r.comment ?? '',
        }))
      : null,
  }
}

export type ReviewResult =
  | 'saved'
  | 'not_found'
  | 'not_reviewer'
  | 'closed'
  | 'released'
  | 'conflicted'
  | 'no_vote'
  | 'bad_scores'
  | 'too_long'

/** The HTTP status for each refusal of a review. */
export const REVIEW_STATUS: Record<Exclude<ReviewResult, 'saved'>, number> = {
  not_found: 404,
  not_reviewer: 403,
  conflicted: 403,
  closed: 409,
  released: 409,
  no_vote: 422,
  bad_scores: 422,
  too_long: 422,
}

const reviewAudit = (
  db: D1Database,
  action: 'review_form_response' | 'declare_review_conflict' | 'release_form_reviews',
  actor: string,
  responseId: string,
  now: number,
  guard: { sql: string; params: unknown[] },
) =>
  db
    .prepare(
      `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
       SELECT ?, ?, ?, ?, 'forms_responses', ?, ? WHERE EXISTS (${guard.sql})`,
    )
    .bind(
      crypto.randomUUID(),
      now,
      actor,
      action,
      responseId,
      auditLogDeleteAfter(now),
      ...guard.params,
    )

/** The round still takes reviews: open and not released. */
const TAKES_REVIEWS = `SELECT 1 FROM forms_review_rounds WHERE id = ? AND closed_at IS NULL AND released_at IS NULL`

/** Checks the round and the person, before anything is written. */
async function openFor(
  db: D1Database,
  def: Definition,
  responseId: string,
  viewer: Viewer,
): Promise<
  { round: RoundRow; review: Review; me: string; ids: string } | Exclude<ReviewResult, 'saved'>
> {
  const round = await latestRound(db, responseId)
  const review = round ? reviewAt(def, round.stage) : undefined
  if (!round || !review) return 'not_found'
  if (!reviews(viewer, review)) return 'not_reviewer'
  if (round.closedAt !== null) return 'closed'
  if (round.releasedAt !== null) return 'released'
  // Every id this person signs in as, looked up once for the checks and the write.
  const ids = await sameSignInIds(db, viewer.id)
  if (await isConflicted(db, responseId, viewer.id, ids)) return 'conflicted'
  return {
    round,
    review,
    me: await reviewerIdIn(db, round.id, viewer.id, ids),
    ids: JSON.stringify(ids),
  }
}

/**
 * A reviewer hands in their review, or changes it, while the round is open and not released.
 * A vote is for, against or abstain; scores give a whole number for each criterion, within its
 * range. The comment is optional.
 */
export async function saveReview(
  sdb: SealedDb,
  def: Definition,
  responseId: string,
  viewer: Viewer,
  input: { vote?: unknown; scores?: unknown; comment?: unknown },
  now = nowSeconds(),
): Promise<ReviewResult> {
  const { db, keys } = sdb
  const open = await openFor(db, def, responseId, viewer)
  if (typeof open === 'string') return open
  const { round, review, me, ids } = open
  let vote: Vote | null = null
  let scores: string | null = null
  if (review.mode === 'vote') {
    if (!(VOTES as readonly unknown[]).includes(input.vote)) return 'no_vote'
    vote = input.vote as Vote
  } else {
    const given =
      input.scores && typeof input.scores === 'object' && !Array.isArray(input.scores)
        ? (input.scores as Record<string, unknown>)
        : null
    if (!given || !validScores(review.criteria ?? [], given)) return 'bad_scores'
    scores = JSON.stringify(given)
  }
  // A secret vote takes no comment: words can say who wrote them (Ezra, #196).
  const comment = typeof input.comment === 'string' && !review.secret ? input.comment.trim() : ''
  if (comment.length > COMMENT_MAX) return 'too_long'
  const name = await seal(
    keys,
    reviewPlace(round.id, me, 'reviewer_name'),
    viewer.name.slice(0, 200) || '-',
  )
  const sealedComment = comment
    ? await seal(keys, reviewPlace(round.id, me, 'comment'), comment)
    : null
  const [written] = await db.batch([
    db
      .prepare(
        `INSERT INTO forms_reviews (id, round_id, response_id, reviewer, reviewer_name, status, vote, scores, comment, at)
         SELECT ?, ?, ?, ?, ?, 'submitted', ?, ?, ?, ? WHERE EXISTS (${TAKES_REVIEWS})
           AND ${NO_OTHER_ID} AND ${NOT_CONFLICTED_AS}
         ON CONFLICT (round_id, reviewer) DO UPDATE SET
           reviewer_name = excluded.reviewer_name, vote = excluded.vote, scores = excluded.scores,
           comment = excluded.comment, at = excluded.at
         WHERE forms_reviews.status = 'submitted'`,
      )
      .bind(
        crypto.randomUUID(),
        round.id,
        responseId,
        me,
        name,
        vote,
        scores,
        sealedComment,
        now,
        round.id,
        round.id,
        ids,
        me,
        responseId,
        ids,
      ),
    reviewAudit(db, 'review_form_response', viewer.id, responseId, now, {
      sql: `SELECT 1 FROM forms_reviews WHERE round_id = ? AND reviewer = ? AND status = 'submitted' AND at = ?`,
      params: [round.id, me, now],
    }),
  ])
  return (written?.meta.changes ?? 0) === 1 ? 'saved' : 'closed'
}

/**
 * A reviewer declares a conflict of interest: anything they wrote in the round goes, and from now
 * on they are refused the response and its reviews.
 */
export async function declareConflict(
  sdb: SealedDb,
  def: Definition,
  responseId: string,
  viewer: Viewer,
  now = nowSeconds(),
): Promise<ReviewResult> {
  const { db, keys } = sdb
  const open = await openFor(db, def, responseId, viewer)
  if (typeof open === 'string') return open
  const { round, me, ids } = open
  // Sealed to the id the row is kept under, so it opens whichever way they signed in (#340).
  const name = await seal(
    keys,
    reviewPlace(round.id, me, 'reviewer_name'),
    viewer.name.slice(0, 200) || '-',
  )
  const [written] = await db.batch([
    db
      .prepare(
        `INSERT INTO forms_reviews (id, round_id, response_id, reviewer, reviewer_name, status, at)
         SELECT ?, ?, ?, ?, ?, 'conflicted', ? WHERE EXISTS (${TAKES_REVIEWS}) AND ${NO_OTHER_ID}
         ON CONFLICT (round_id, reviewer) DO UPDATE SET
           status = 'conflicted', vote = NULL, scores = NULL, comment = NULL, at = excluded.at
         WHERE forms_reviews.status = 'submitted'`,
      )
      .bind(crypto.randomUUID(), round.id, responseId, me, name, now, round.id, round.id, ids, me),
    reviewAudit(db, 'declare_review_conflict', viewer.id, responseId, now, {
      sql: `SELECT 1 FROM forms_reviews WHERE round_id = ? AND reviewer = ? AND status = 'conflicted' AND at = ?`,
      params: [round.id, me, now],
    }),
  ])
  return (written?.meta.changes ?? 0) === 1 ? 'saved' : 'closed'
}

export type ReleaseResult = 'released' | 'not_found' | 'forbidden' | 'closed' | 'conflicted'

/** Somebody who may decide releases a round: reviewers see its result, and no review changes. */
export async function releaseRound(
  db: D1Database,
  def: Definition,
  responseId: string,
  viewer: Viewer,
  now = nowSeconds(),
): Promise<ReleaseResult> {
  if (!decides(viewer)) return 'forbidden'
  const round = await latestRound(db, responseId)
  const review = round ? reviewAt(def, round.stage) : undefined
  if (!round || !review) return 'not_found'
  if (await isConflicted(db, responseId, viewer.id)) return 'conflicted'
  if (round.closedAt !== null || round.releasedAt !== null) return 'closed'
  const [updated] = await db.batch([
    db
      .prepare(
        `UPDATE forms_review_rounds SET released_at = ?, released_by = ?
         WHERE id = ? AND released_at IS NULL AND closed_at IS NULL`,
      )
      .bind(now, viewer.id, round.id),
    reviewAudit(db, 'release_form_reviews', viewer.id, responseId, now, {
      sql: `SELECT 1 FROM forms_review_rounds WHERE id = ? AND released_by = ? AND released_at = ?`,
      params: [round.id, viewer.id, now],
    }),
    ...(review.secret ? unlinkSecretStatements(db, responseId, round.stage, now) : []),
  ])
  return (updated?.meta.changes ?? 0) === 1 ? 'released' : 'closed'
}

export interface Waiting {
  formId: string
  slug: string
  title: string
  responseId: string
  receivedAt: number
  stage: string
  mode: Review['mode']
  /** Whether this person has handed in a review yet. */
  done: boolean
  released: boolean
  openedAt: number
}

/** The most rounds the queue looks at once. */
export const QUEUE_MAX = 200

/**
 * The reviews this person is asked for now: every open round at a stage whose reviewer role they
 * hold, on a form they may read, less any where they declared a conflict, and less any released
 * before they reviewed, as there is nothing left for them to do. Oldest first. The forms, versions
 * and stages they review are worked out first and bound into the query, so other forms' rounds
 * never crowd theirs out of the limit (Theo, #196). It names the form and when the response
 * arrived, never an answer, so it is not audited as a read.
 */
// A response past its deletion date is gone (P3), even before the daily job deletes it (#347).
export async function waitingFor(
  db: D1Database,
  viewer: Viewer,
  now = Math.floor(Date.now() / 1000),
): Promise<Waiting[]> {
  if (!viewer.permissions.has('submissions.read')) return []
  const forms = new Map<string, { form: StoredForm; live: StoredVersion }>()
  const versions = new Map<string, StoredVersion>()
  const places: string[] = []
  for (const form of await listForms(db)) {
    const live = await usableLiveVersion(db, form)
    if (!live || !mayRead(live, viewer.roles)) continue
    forms.set(form.id, { form, live })
    for (const version of await publishedVersions(db, form.id))
      for (const stage of version.definition.workflow?.stages ?? []) {
        const review = reviewAt(version.definition, stage.key)
        if (!review || !reviews(viewer, review)) continue
        versions.set(version.id, version)
        places.push(`${version.id} ${stage.key}`)
      }
  }
  if (!places.length) return []
  const { results } = await db
    .prepare(
      `SELECT n.id AS round_id, n.stage, n.opened_at, n.released_at, r.id AS response_id,
              r.received_at, r.form_id, r.version_id,
              EXISTS (SELECT 1 FROM forms_reviews w WHERE w.round_id = n.id AND w.reviewer IN (SELECT value FROM json_each(?1))
                      AND w.status = 'submitted') AS done
       FROM forms_review_rounds n JOIN forms_responses r ON r.id = n.response_id
       WHERE n.closed_at IS NULL
         AND r.delete_after > ?3
         AND r.version_id || ' ' || n.stage IN (SELECT value FROM json_each(?2))
         AND NOT EXISTS (SELECT 1 FROM forms_reviews c WHERE c.response_id = r.id
                         AND c.reviewer IN (SELECT value FROM json_each(?1)) AND c.status = 'conflicted')
         AND (n.released_at IS NULL OR EXISTS (SELECT 1 FROM forms_reviews w
              WHERE w.round_id = n.id AND w.reviewer IN (SELECT value FROM json_each(?1)) AND w.status = 'submitted'))
       ORDER BY n.opened_at, n.id LIMIT ${QUEUE_MAX}`,
    )
    // Every id this person signs in as, so a review or conflict under the other counts (#340).
    .bind(JSON.stringify(await sameSignInIds(db, viewer.id)), JSON.stringify(places), now)
    .all<{
      round_id: string
      stage: string
      opened_at: number
      released_at: number | null
      response_id: string
      received_at: number
      form_id: string
      version_id: string
      done: number
    }>()
  return results.flatMap((r) => {
    const readable = forms.get(r.form_id)
    const def = versions.get(r.version_id)?.definition
    const review = def ? reviewAt(def, r.stage) : undefined
    if (!readable || !def || !review) return []
    return [
      {
        formId: r.form_id,
        slug: readable.form.slug,
        title: readable.live.definition.presentation?.title?.trim() || readable.form.slug,
        responseId: r.response_id,
        receivedAt: r.received_at,
        stage: stageOf(def, r.stage)?.name ?? r.stage,
        mode: review.mode,
        done: r.done === 1,
        released: r.released_at !== null,
        openedAt: r.opened_at,
      },
    ]
  })
}

/**
 * Every comment reviewers have written on a response, in any round, for the safeguarding
 * hand-over of the whole response (SG6, Ezra on #196): they are words about the person, so they
 * go across with it rather than being lost.
 */
export async function reviewCommentsFor(
  sdb: SealedDb,
  responseId: string,
): Promise<{ reviewer: string; stage: string; comment: string }[]> {
  const { db, keys } = sdb
  const { results } = await db
    .prepare(
      `SELECT w.round_id, w.reviewer, w.reviewer_name, n.stage, w.comment
       FROM forms_reviews w JOIN forms_review_rounds n ON n.id = w.round_id
       WHERE w.response_id = ? AND w.comment IS NOT NULL ORDER BY w.at, w.id`,
    )
    .bind(responseId)
    .all<{
      round_id: string
      reviewer: string
      reviewer_name: string
      stage: string
      comment: string
    }>()
  return Promise.all(
    results.map(async (r) => ({
      reviewer: await openStored(
        keys,
        reviewPlace(r.round_id, r.reviewer, 'reviewer_name'),
        r.reviewer_name,
      ),
      stage: r.stage,
      comment: await openStored(keys, reviewPlace(r.round_id, r.reviewer, 'comment'), r.comment),
    })),
  )
}

/**
 * A comment this person can see on a response's latest round, for passing it to safeguarding on
 * its own: their own, or one the round shows them with its reviewer's name.
 */
export async function visibleComment(
  sdb: SealedDb,
  def: Definition,
  responseId: string,
  reviewId: string,
  viewer: Viewer,
): Promise<{
  id: string
  reviewer: string
  stage: string
  comment: string
  stored: string
  at: number
} | null> {
  const { db, keys } = sdb
  const view = await roundView(sdb, def, responseId, viewer)
  const seen =
    !!view && (view.mine?.id === reviewId || !!view.reviews?.some((r) => r.id === reviewId))
  if (!seen) return null
  const row = await db
    .prepare(
      `SELECT id, round_id, reviewer, reviewer_name, comment, at FROM forms_reviews
       WHERE id = ? AND response_id = ? AND comment IS NOT NULL`,
    )
    .bind(reviewId, responseId)
    .first<{
      id: string
      round_id: string
      reviewer: string
      reviewer_name: string
      comment: string
      at: number
    }>()
  if (!row) return null
  return {
    id: row.id,
    reviewer: await openStored(
      keys,
      reviewPlace(row.round_id, row.reviewer, 'reviewer_name'),
      row.reviewer_name,
    ),
    stage: view!.stageKey,
    comment: await openStored(
      keys,
      reviewPlace(row.round_id, row.reviewer, 'comment'),
      row.comment,
    ),
    // The comment as stored (sealed), so the hand-over blanks exactly the copy it read.
    stored: row.comment,
    at: row.at,
  }
}
