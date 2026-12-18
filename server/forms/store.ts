import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types'
import { anotherApproverExists } from './approvers'
import {
  checkDefinition,
  parseDefinition,
  publishable,
  type Definition,
  type Problem,
} from '../../shared/forms/engine'
import {
  PLATFORM_CHECKS,
  needsSecondApproval,
  policyProblems,
  type FormSettings,
  type PolicyProblem,
} from '../../shared/forms/policy'
import { RESERVED_SLUGS, SLUG_PATTERN, settingsSchema } from '../../shared/forms/settings'
import { findPurpose } from '../../shared/privacy/purposes'
import { logFormCode } from '../utils/forms/handler'
import { auditLogDeleteAfter, nowSeconds, retentionRule } from '../utils/retention'

/**
 * Forms and their versions in D1 (ADR-0011 phase 2). Every function takes the database and the
 * acting person's id, and does one thing in one batch, with its audit entry in the same batch.
 * Nothing here checks permissions: the routes do that before calling in.
 */

export interface StoredVersion {
  id: string
  formId: string
  state: 'draft' | 'pending' | 'published' | 'superseded'
  number: number | null
  definition: Definition
  settings: FormSettings
  editRevision: number
  editedBy: string
  requestedBy: string | null
}

export interface StoredForm {
  id: string
  slug: string
  status: 'draft' | 'open' | 'closed'
  liveVersion: number | null
  opensAt: number | null
  closesAt: number | null
  responseCap: number | null
  responseCount: number
}

interface FormRow {
  id: string
  slug: string
  status: StoredForm['status']
  live_version: number | null
  opens_at: number | null
  closes_at: number | null
  response_cap: number | null
  response_count: number
}

interface VersionRow {
  id: string
  form_id: string
  state: StoredVersion['state']
  number: number | null
  definition: string
  settings: string
  edit_revision: number
  edited_by: string
  requested_by: string | null
}

/** Seconds in a day: the forms list gives arrival days, never times (#388). */
const DAY = 86_400
const FORM_COLUMNS = `id, slug, status, live_version, opens_at, closes_at, response_cap, response_count`
const VERSION_COLUMNS = `id, form_id, state, number, definition, settings, edit_revision, edited_by, requested_by`

function toForm(row: FormRow): StoredForm {
  return {
    id: row.id,
    slug: row.slug,
    status: row.status,
    liveVersion: row.live_version,
    opensAt: row.opens_at,
    closesAt: row.closes_at,
    responseCap: row.response_cap,
    responseCount: row.response_count,
  }
}

/**
 * A stored version, read back and checked again. A row that no longer parses (changed outside
 * the app, or written by older code) throws, so a broken form is never shown or answered.
 */
function toVersion(row: VersionRow): StoredVersion {
  const parsed = parseDefinition(JSON.parse(row.definition))
  const settings = settingsSchema.safeParse(JSON.parse(row.settings))
  if (!parsed.ok || !settings.success) throw new Error('form_version_invalid')
  return {
    id: row.id,
    formId: row.form_id,
    state: row.state,
    number: row.number,
    definition: parsed.definition,
    settings: settings.data,
    editRevision: row.edit_revision,
    editedBy: row.edited_by,
    requestedBy: row.requested_by,
  }
}

/** An audit entry written only if the version did get published in the same batch. */
const publishedAudit = (
  db: D1Database,
  action: 'publish_form_version' | 'approve_form_version' | 'approve_form_version_alone',
  formId: string,
  versionId: string,
  actor: string,
  now: number,
) =>
  db
    .prepare(
      `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
       SELECT ?, ?, ?, ?, 'forms_forms', ?, ?
       WHERE EXISTS (SELECT 1 FROM forms_versions WHERE id = ? AND state = 'published' AND published_at = ?)`,
    )
    .bind(crypto.randomUUID(), now, actor, action, formId, auditLogDeleteAfter(now), versionId, now)

/**
 * Records that the actor saved a revision of the version, so `approve` can refuse anyone who
 * wrote any part of it (SRV-03). Goes in the same batch as the save, and only if the save
 * happened: the version must now be at `revision` and saved by them.
 */
const editorStatement = (db: D1Database, versionId: string, actor: string, revision: number) =>
  db
    .prepare(
      `INSERT INTO forms_version_editors (version_id, actor)
       SELECT ?, ? WHERE EXISTS (SELECT 1 FROM forms_versions WHERE id = ? AND state = 'draft'
                                 AND edit_revision = ? AND edited_by = ?)
       ON CONFLICT (version_id, actor) DO NOTHING`,
    )
    .bind(versionId, actor, versionId, revision, actor)

export async function findFormBySlug(db: D1Database, slug: string): Promise<StoredForm | null> {
  const row = await db
    .prepare(`SELECT ${FORM_COLUMNS} FROM forms_forms WHERE slug = ?`)
    .bind(slug)
    .first<FormRow>()
  return row ? toForm(row) : null
}

export async function findForm(db: D1Database, id: string): Promise<StoredForm | null> {
  const row = await db
    .prepare(`SELECT ${FORM_COLUMNS} FROM forms_forms WHERE id = ?`)
    .bind(id)
    .first<FormRow>()
  return row ? toForm(row) : null
}

/** A form in the admin's lists: its state, its purpose and how many responses it holds. */
export interface ListedForm extends StoredForm {
  /**
   * The purpose of the live version, else of the draft or pending one: it decides which admin
   * area the form is in (#321). `null` only if the form somehow has no version.
   */
  purpose: string | null
  /**
   * Responses stored and not yet past their deletion date, as the export counts them. Rows the
   * nightly job hasn't removed yet are left out. `responseCount` counts every one received, for
   * the cap.
   */
  kept: number
  /** Of those, the ones with no decision yet (`decided_at` is set by a decision move). */
  waiting: number
  /**
   * The UTC day the oldest of the waiting ones arrived (Unix seconds at that day's start), or
   * `null` when none waits. A day only, for the overview's "oldest waiting" line: never the exact
   * time, whose it is or what it says (Ezra, #388).
   */
  oldestWaitingAt: number | null
  /**
   * Of those kept, the ones nobody has replied to yet (`replied_at` is set by a reply), for the
   * overview's say hello tile (D31). Counted for every form; only say hello shows it.
   */
  unreplied: number
  /** The UTC day the oldest of the unreplied ones arrived, as for `oldestWaitingAt`. */
  oldestUnrepliedAt: number | null
}

/**
 * Every form, with its purpose and how many responses are kept and waiting for a decision
 * (#321). Names, states and counts only: nothing anyone wrote is read. With `pendingOnly`, only
 * the forms with a version waiting for a second approver (#165).
 */
export async function listForms(
  db: D1Database,
  { pendingOnly = false, now = nowSeconds() }: { pendingOnly?: boolean; now?: number } = {},
): Promise<ListedForm[]> {
  const { results } = await db
    .prepare(
      `SELECT ${FORM_COLUMNS},
         (SELECT json_extract(v.settings, '$.purpose') FROM forms_versions v
          WHERE v.form_id = forms_forms.id
          ORDER BY CASE WHEN v.number = forms_forms.live_version THEN 0
                        WHEN v.state IN ('draft', 'pending') THEN 1 ELSE 2 END,
                   v.number DESC
          LIMIT 1) AS purpose,
         (SELECT COUNT(*) FROM forms_responses r
          WHERE r.form_id = forms_forms.id AND r.delete_after > ?) AS kept,
         (SELECT COUNT(*) FROM forms_responses r
          WHERE r.form_id = forms_forms.id AND r.delete_after > ?
            AND r.decided_at IS NULL) AS waiting,
         (SELECT MIN(r.received_at) FROM forms_responses r
          WHERE r.form_id = forms_forms.id AND r.delete_after > ?
            AND r.decided_at IS NULL) AS oldest_waiting_at,
         (SELECT COUNT(*) FROM forms_responses r
          WHERE r.form_id = forms_forms.id AND r.delete_after > ?
            AND r.replied_at IS NULL) AS unreplied,
         (SELECT MIN(r.received_at) FROM forms_responses r
          WHERE r.form_id = forms_forms.id AND r.delete_after > ?
            AND r.replied_at IS NULL) AS oldest_unreplied_at
       FROM forms_forms
       ${
         pendingOnly
           ? `WHERE EXISTS (SELECT 1 FROM forms_versions p
                            WHERE p.form_id = forms_forms.id AND p.state = 'pending')`
           : ''
       }
       ORDER BY slug`,
    )
    .bind(now, now, now, now, now)
    .all<
      FormRow & {
        purpose: unknown
        kept: number
        waiting: number
        oldest_waiting_at: number | null
        unreplied: number
        oldest_unreplied_at: number | null
      }
    >()
  return results.map((row) => ({
    ...toForm(row),
    purpose: typeof row.purpose === 'string' ? row.purpose : null,
    kept: row.kept,
    waiting: row.waiting,
    oldestWaitingAt:
      row.oldest_waiting_at === null ? null : row.oldest_waiting_at - (row.oldest_waiting_at % DAY),
    unreplied: row.unreplied,
    oldestUnrepliedAt:
      row.oldest_unreplied_at === null
        ? null
        : row.oldest_unreplied_at - (row.oldest_unreplied_at % DAY),
  }))
}

/** The version people answer, or `null` before the first publish. */
export async function liveVersion(db: D1Database, form: StoredForm): Promise<StoredVersion | null> {
  if (form.liveVersion === null) return null
  const row = await db
    .prepare(`SELECT ${VERSION_COLUMNS} FROM forms_versions WHERE form_id = ? AND number = ?`)
    .bind(form.id, form.liveVersion)
    .first<VersionRow>()
  return row ? toVersion(row) : null
}

/**
 * The live version, if the purpose rules still allow it. `purposes.ts` can change under a live
 * form (a purpose loses free text, a reader role goes, the retention shortens): until it is
 * published again under the new rules, nobody answers it or reads its responses, and a code is
 * logged so the team knows to fix it. ADR-0011 runs the rules on every read, not only on publish.
 */
export async function usableLiveVersion(
  db: D1Database,
  form: StoredForm,
): Promise<StoredVersion | null> {
  const live = await liveVersion(db, form)
  if (live && policyProblems(live.definition, live.settings).length > 0) {
    logFormCode('form_version_policy')
    return null
  }
  return live
}

export async function versionById(db: D1Database, id: string): Promise<StoredVersion | null> {
  const row = await db
    .prepare(`SELECT ${VERSION_COLUMNS} FROM forms_versions WHERE id = ?`)
    .bind(id)
    .first<VersionRow>()
  return row ? toVersion(row) : null
}

/** Every version a form has published, the live one included: those responses can be on. */
export async function publishedVersions(db: D1Database, formId: string): Promise<StoredVersion[]> {
  const { results } = await db
    .prepare(
      `SELECT ${VERSION_COLUMNS} FROM forms_versions
       WHERE form_id = ? AND state IN ('published', 'superseded') ORDER BY number`,
    )
    .bind(formId)
    .all<VersionRow>()
  return results.map(toVersion)
}

/** The draft or pending version, if there is one. */
export async function workingVersion(
  db: D1Database,
  formId: string,
): Promise<StoredVersion | null> {
  const row = await db
    .prepare(
      `SELECT ${VERSION_COLUMNS} FROM forms_versions WHERE form_id = ? AND state IN ('draft', 'pending')`,
    )
    .bind(formId)
    .first<VersionRow>()
  return row ? toVersion(row) : null
}

export type CreateResult =
  | { ok: true; id: string }
  | { ok: false; error: 'slug_invalid' | 'slug_taken' | 'settings_invalid' }

const BLANK: Definition = { format: 1, pages: [{ id: 'page-1', title: 'Page 1', items: [] }] }

/** A new form, with a blank draft under the given purpose. */
export async function createForm(
  db: D1Database,
  input: { slug: unknown; settings: unknown },
  actor: string,
  now = nowSeconds(),
): Promise<CreateResult> {
  if (
    typeof input.slug !== 'string' ||
    !SLUG_PATTERN.test(input.slug) ||
    (RESERVED_SLUGS as readonly string[]).includes(input.slug)
  )
    return { ok: false, error: 'slug_invalid' }
  const settings = settingsSchema.safeParse(input.settings)
  // A purpose not in the reviewed list can't be collected (ADR-0010), so no form starts under one.
  if (!settings.success || !findPurpose(settings.data.purpose))
    return { ok: false, error: 'settings_invalid' }
  const id = crypto.randomUUID()
  const versionId = crypto.randomUUID()
  const [inserted] = await db.batch([
    db
      .prepare(
        `INSERT INTO forms_forms (id, slug, created_at, created_by) VALUES (?, ?, ?, ?)
         ON CONFLICT (slug) DO NOTHING`,
      )
      .bind(id, input.slug, now, actor),
    db
      .prepare(
        `INSERT INTO forms_versions (id, form_id, state, definition, settings, edited_at, edited_by)
         SELECT ?, ?, 'draft', ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM forms_forms WHERE id = ?)`,
      )
      .bind(versionId, id, JSON.stringify(BLANK), JSON.stringify(settings.data), now, actor, id),
    // Whoever started the draft chose its purpose and readers, so they count as an editor.
    editorStatement(db, versionId, actor, 1),
    db
      .prepare(
        `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
         SELECT ?, ?, ?, 'create_form', 'forms_forms', ?, ? WHERE EXISTS (SELECT 1 FROM forms_forms WHERE id = ?)`,
      )
      .bind(crypto.randomUUID(), now, actor, id, auditLogDeleteAfter(now), id),
  ])
  if ((inserted?.meta.changes ?? 0) !== 1) return { ok: false, error: 'slug_taken' }
  return { ok: true, id }
}

export interface Problems {
  engine: Problem[]
  policy: PolicyProblem[]
  /** True when nothing stops it being published. Warnings alone do not. */
  publishable: boolean
}

export function problemsOf(definition: Definition, settings: FormSettings): Problems {
  const engine = checkDefinition(definition, PLATFORM_CHECKS)
  const policy = policyProblems(definition, settings)
  return { engine, policy, publishable: publishable(engine) && policy.length === 0 }
}

export type SaveResult =
  | { ok: true; revision: number; problems: Problems }
  | { ok: false; error: 'not_found' | 'invalid' | 'changed' | 'pending' }

/**
 * Saves the draft. `revision` is the one the editor started from: if someone else has saved
 * since, nothing is written and the editor is told (`changed`). A draft only has to parse; the
 * reply says what stops it being published.
 */
export async function saveDraft(
  db: D1Database,
  formId: string,
  input: { revision: unknown; definition: unknown; settings: unknown },
  actor: string,
  now = nowSeconds(),
): Promise<SaveResult> {
  const parsed = parseDefinition(input.definition)
  const settings = settingsSchema.safeParse(input.settings)
  if (!parsed.ok || !settings.success || !Number.isInteger(input.revision))
    return { ok: false, error: 'invalid' }
  const working = await workingVersion(db, formId)
  if (working === null) {
    // After a publish there is no draft: the first save starts one from what was sent, but only
    // from the revision that was published. An editor still holding an older copy is told it
    // changed, so the last edits before the publish are never quietly taken back out.
    const form = await findForm(db, formId)
    if (form === null) return { ok: false, error: 'not_found' }
    const live = await liveVersion(db, form)
    const from = live?.editRevision ?? 0
    if (input.revision !== from) return { ok: false, error: 'changed' }
    const versionId = crypto.randomUUID()
    try {
      await db.batch([
        db
          .prepare(
            `INSERT INTO forms_versions (id, form_id, state, definition, settings, edit_revision,
                                         edited_at, edited_by)
             VALUES (?, ?, 'draft', ?, ?, ?, ?, ?)`,
          )
          .bind(
            versionId,
            formId,
            JSON.stringify(parsed.definition),
            JSON.stringify(settings.data),
            from + 1,
            now,
            actor,
          ),
        editorStatement(db, versionId, actor, from + 1),
      ])
    } catch (error) {
      // Two first saves at once: the one working version per form index lets one through.
      if (String(error).includes('UNIQUE constraint failed')) return { ok: false, error: 'changed' }
      throw error
    }
    return { ok: true, revision: from + 1, problems: problemsOf(parsed.definition, settings.data) }
  }
  if (working.state === 'pending') return { ok: false, error: 'pending' }
  const [updated] = await db.batch([
    db
      .prepare(
        `UPDATE forms_versions SET definition = ?, settings = ?, edit_revision = edit_revision + 1,
                edited_at = ?, edited_by = ?
         WHERE id = ? AND state = 'draft' AND edit_revision = ?`,
      )
      .bind(
        JSON.stringify(parsed.definition),
        JSON.stringify(settings.data),
        now,
        actor,
        working.id,
        input.revision,
      ),
    editorStatement(db, working.id, actor, (input.revision as number) + 1),
  ])
  if ((updated?.meta.changes ?? 0) !== 1) return { ok: false, error: 'changed' }
  return {
    ok: true,
    revision: working.editRevision + 1,
    problems: problemsOf(parsed.definition, settings.data),
  }
}

export type PublishResult =
  | { ok: true; result: 'published'; number: number }
  | { ok: true; result: 'awaiting_approval' }
  | {
      ok: false
      error:
        | 'not_found'
        | 'changed'
        | 'checks_failed'
        | 'same_person'
        | 'not_pending'
        | 'confirm_required'
      problems?: Problems
    }

/** Publishes a working version as the next number, superseding the live one, in one batch. */
function publishStatements(
  db: D1Database,
  form: StoredForm,
  version: StoredVersion,
  actor: string,
  now: number,
  approvedBy: string | null,
  options: {
    audit: 'publish_form_version' | 'approve_form_version' | 'approve_form_version_alone'
  } = {
    audit: 'publish_form_version',
  },
) {
  const number = (form.liveVersion ?? 0) + 1
  return {
    number,
    statements: [
      // Only if the working version is still the one checked, so a lost race changes nothing.
      db
        .prepare(
          `UPDATE forms_versions SET state = 'superseded' WHERE form_id = ? AND state = 'published'
             AND EXISTS (SELECT 1 FROM forms_versions WHERE id = ? AND state = ? AND edit_revision = ?)`,
        )
        .bind(form.id, version.id, version.state, version.editRevision),
      db
        .prepare(
          `UPDATE forms_versions SET state = 'published', number = ?, published_at = ?, published_by = ?,
                  approved_by = ?
           WHERE id = ? AND state = ? AND edit_revision = ?`,
        )
        .bind(number, now, actor, approvedBy, version.id, version.state, version.editRevision),
      db
        .prepare(
          `UPDATE forms_forms SET live_version = ? WHERE id = ? AND live_version IS ?
             AND EXISTS (SELECT 1 FROM forms_versions WHERE id = ? AND state = 'published')`,
        )
        .bind(number, form.id, form.liveVersion, version.id),
      publishedAudit(db, options.audit, form.id, version.id, actor, now),
      // Who saved it matters only while it waits to be approved; once live, `approved_by` and
      // `published_by` say who was accountable, so its editors are not kept (Ezra, #254).
      db
        .prepare(
          `DELETE FROM forms_version_editors WHERE version_id = ?
             AND EXISTS (SELECT 1 FROM forms_versions WHERE id = ? AND state = 'published' AND published_at = ?)`,
        )
        .bind(version.id, version.id, now),
    ],
  }
}

/**
 * Publishes the draft, or, when the change needs a second person (`needsSecondApproval`), freezes
 * it as pending for someone else to approve. `revision` is the draft the publisher looked at, so
 * they never publish a change they have not seen.
 */
export async function requestPublish(
  db: D1Database,
  formId: string,
  revision: unknown,
  actor: string,
  now = nowSeconds(),
): Promise<PublishResult> {
  const form = await findForm(db, formId)
  const working = form ? await workingVersion(db, formId) : null
  if (!form || !working || working.state !== 'draft') return { ok: false, error: 'not_found' }
  if (working.editRevision !== revision) return { ok: false, error: 'changed' }
  const problems = problemsOf(working.definition, working.settings)
  if (!problems.publishable) return { ok: false, error: 'checks_failed', problems }

  const live = await liveVersion(db, form)
  const previous = live && { definition: live.definition, settings: live.settings }
  if (needsSecondApproval(previous, working)) {
    // One batch: the audit entry is written only if this request froze the version.
    const [frozen] = await db.batch([
      db
        .prepare(
          `UPDATE forms_versions SET state = 'pending', requested_by = ?
           WHERE id = ? AND state = 'draft' AND edit_revision = ?`,
        )
        .bind(actor, working.id, working.editRevision),
      db
        .prepare(
          `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
           SELECT ?, ?, ?, 'request_second_approval', 'forms_forms', ?, ?
           WHERE EXISTS (SELECT 1 FROM forms_versions WHERE id = ? AND state = 'pending'
                         AND requested_by = ? AND edit_revision = ?)`,
        )
        .bind(
          crypto.randomUUID(),
          now,
          actor,
          form.id,
          auditLogDeleteAfter(now),
          working.id,
          actor,
          working.editRevision,
        ),
    ])
    if ((frozen?.meta.changes ?? 0) !== 1) return { ok: false, error: 'changed' }
    return { ok: true, result: 'awaiting_approval' }
  }

  const { number, statements } = publishStatements(db, form, working, actor, now, null)
  const results = await db.batch(statements)
  if ((results[1]?.meta.changes ?? 0) !== 1) return { ok: false, error: 'changed' }
  return { ok: true, result: 'published', number }
}

/**
 * Every actor id the same person signs in as: a platform session's `person:<id>` and the
 * `mail:<sub>` of the Kinmeet mail account matched to them by `people.oidc_sub`, whichever one
 * `actor` is. An id matched to no one is just itself. Reads only ids, never a sealed column, so it
 * needs no keys. `actorIdsOf` (server/identity/people.ts) does the same from a person id.
 */
export async function sameSignInIds(db: D1Database, actor: string): Promise<string[]> {
  const ids = [actor]
  if (actor.startsWith('person:')) {
    const row = await db
      .prepare(`SELECT oidc_sub FROM people WHERE id = ?`)
      .bind(actor.slice('person:'.length))
      .first<{ oidc_sub: string | null }>()
    if (row?.oidc_sub) ids.push(`mail:${row.oidc_sub}`)
  } else if (actor.startsWith('mail:')) {
    const row = await db
      .prepare(`SELECT id FROM people WHERE oidc_sub = ?`)
      .bind(actor.slice('mail:'.length))
      .first<{ id: string }>()
    if (row) ids.push(`person:${row.id}`)
  }
  return ids
}

/**
 * Whether the person signing in as any of `ids` (`sameSignInIds`) asked for this version, last
 * saved it or saved any revision of it (`forms_version_editors`). Such a person may not give its
 * second approval, unless nobody else can (`approve`).
 */
export async function ownsVersion(
  db: D1Database,
  version: { id: string; requestedBy: string | null; editedBy: string | null },
  ids: readonly string[],
): Promise<boolean> {
  if (ids.some((id) => id === version.requestedBy || id === version.editedBy)) return true
  const edited = await db
    .prepare(
      `SELECT 1 FROM forms_version_editors
       WHERE version_id = ? AND actor IN (${ids.map(() => '?').join(', ')})`,
    )
    .bind(version.id, ...ids)
    .first()
  return Boolean(edited)
}

/**
 * The second person's approval. They must be someone other than whoever asked to publish and
 * whoever saved any revision of it (`forms_version_editors`), under any id they sign in as
 * (`sameSignInIds`), and they approve exactly the version they were shown.
 *
 * The one exception (the founder, 16 December 2026): while nobody else holds
 * `forms.approve_second` (`anotherApproverExists`), the person who asked for it or changed it may
 * approve it themselves, once they confirm they have checked each reason it needed a second
 * person (`confirmedAlone`, or `confirm_required`), and it is audited as
 * `approve_form_version_alone`.
 */
export async function approve(
  db: D1Database,
  formId: string,
  revision: unknown,
  actor: string,
  { confirmedAlone = false, now = nowSeconds() }: { confirmedAlone?: boolean; now?: number } = {},
): Promise<PublishResult> {
  const form = await findForm(db, formId)
  const working = form ? await workingVersion(db, formId) : null
  if (!form || !working) return { ok: false, error: 'not_found' }
  if (working.state !== 'pending') return { ok: false, error: 'not_pending' }
  if (working.editRevision !== revision) return { ok: false, error: 'changed' }
  const ids = await sameSignInIds(db, actor)
  const own = await ownsVersion(db, working, ids)
  if (own && (await anotherApproverExists(db, ids, now))) return { ok: false, error: 'same_person' }
  if (own && !confirmedAlone) return { ok: false, error: 'confirm_required' }
  // The rules may have changed since it was asked for: check again.
  const problems = problemsOf(working.definition, working.settings)
  if (!problems.publishable) return { ok: false, error: 'checks_failed', problems }
  // The approver publishes, so the version records them, with the person who asked already on
  // record as `requested_by` and in the `request_second_approval` entry.
  // Approving alone records no second approver (`approved_by` stays empty, and the table refuses
  // one equal to `requested_by`); the audit action says it was approved alone.
  const { number, statements } = publishStatements(
    db,
    form,
    working,
    actor,
    now,
    own ? null : actor,
    {
      audit: own ? 'approve_form_version_alone' : 'approve_form_version',
    },
  )
  const results = await db.batch(statements)
  if ((results[1]?.meta.changes ?? 0) !== 1) return { ok: false, error: 'changed' }
  return { ok: true, result: 'published', number }
}

/**
 * Sends a pending version back to draft, so it can be changed. Anyone who may edit can. That
 * clears who asked for it, so who withdrew it is audited in the same batch (SRV-11). The editors
 * stay on record: whoever wrote it still may not approve it.
 */
export async function withdraw(
  db: D1Database,
  formId: string,
  actor: string,
  now = nowSeconds(),
): Promise<boolean> {
  const [withdrawn] = await db.batch([
    db
      .prepare(
        `UPDATE forms_versions SET state = 'draft', requested_by = NULL, edit_revision = edit_revision + 1
         WHERE form_id = ? AND state = 'pending'`,
      )
      .bind(formId),
    db
      .prepare(
        `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
         SELECT ?, ?, ?, 'withdraw_form_version', 'forms_forms', ?, ? WHERE changes() = 1`,
      )
      .bind(crypto.randomUUID(), now, actor, formId, auditLogDeleteAfter(now)),
  ])
  return (withdrawn?.meta.changes ?? 0) === 1
}

/**
 * `months` after the Unix time `f` in SQL, as `addMonths` does it: the same calendar month on, or
 * the last day of the month when it is shorter, at the same time of day. `f` is fixed SQL text.
 */
const monthsAfterSql = (f: string) =>
  `min(unixepoch(${f}, 'unixepoch', '+' || ?1 || ' months'),
       unixepoch(${f}, 'unixepoch', 'start of month', '+' || (?1 + 1) || ' months', '-1 day')
         + ${f} % 86400)`

/**
 * How a change to a form moves the round-close dates: `to` is the round's close as it is now, or
 * `null` to count from receipt. With `from`, only responses of the round now running (received
 * since `round_started_at`) and still dated from that close are re-dated, so a finished round's
 * responses, or ones dated from an early close, keep their dates.
 * With `earlierOnly`, any response may move, but only to an earlier date.
 */
type Redate = { to: number | null } & ({ from: number | null } | { earlierOnly: true })

/**
 * Re-dates the kept responses whose deletion date counts from the round's close (the
 * `round_close` backstop, D-12), so the date follows the round's close as it is now, not as it was
 * when each response arrived (Ezra, #225). Only responses whose outcome has not been told are
 * moved: once it has, the date counts from that. A response already past its date stays gone, even
 * if the deletion job has not reached it yet. Each statement runs only while the form still has the
 * `guard` status and closing time, so a statement that lost a race changes nothing.
 */
function redateStatements(
  db: D1Database,
  versions: StoredVersion[],
  formId: string,
  move: Redate,
  guard: { status: StoredForm['status']; closesAt: number | null },
  now: number,
): D1PreparedStatement[] {
  const matching = 'from' in move
  return versions.flatMap((version) => {
    const purpose = findPurpose(version.settings.purpose)
    if (!purpose) return []
    const rule = retentionRule(purpose, version.settings.retentionMonths)
    if (rule.backstop !== 'round_close') return []
    return [
      db
        .prepare(
          `UPDATE forms_responses SET delete_after = (
             SELECT CASE WHEN ?9 THEN n ELSE min(forms_responses.delete_after, n) END
             FROM (
               SELECT ${monthsAfterSql('f')} AS n
               FROM (SELECT max(received_at, coalesce(?2, received_at)) AS f)
             )
           )
           WHERE version_id = ?3 AND outcome_told_at IS NULL AND delete_after > ?7
             AND (?9 = 0 OR (
               delete_after = (
                 SELECT ${monthsAfterSql('g')}
                 FROM (SELECT max(received_at, coalesce(?8, received_at)) AS g)
               )
               AND received_at >= coalesce(
                 (SELECT round_started_at FROM forms_forms WHERE id = ?4), 0
               )
             ))
             AND EXISTS (
               SELECT 1 FROM forms_forms WHERE id = ?4 AND status = ?5 AND closes_at IS ?6
             )`,
        )
        .bind(
          rule.months,
          move.to,
          version.id,
          formId,
          guard.status,
          guard.closesAt,
          now,
          matching ? move.from : null,
          matching ? 1 : 0,
        ),
    ]
  })
}

/**
 * How opening or closing a form moves the round-close dates (Ezra, #225). Closing it early ends the
 * round now, so the responses dated from its closing time are re-dated from this moment; closing it
 * after its closing time changes nothing. Opening it again never moves a date later: the closing
 * time may by then be the next round's, and a finished round's responses must not follow it.
 */
function statusRedate(status: 'open' | 'closed', closesAt: number | null, now: number): Redate {
  return status === 'closed'
    ? { from: closesAt, to: closesAt === null ? null : Math.min(closesAt, now) }
    : { earlierOnly: true, to: closesAt }
}

/**
 * Opens or closes a published form, and moves the round-close dates as `statusRedate` says.
 * Setting the status it already has re-dates nothing.
 */
export async function setStatus(
  db: D1Database,
  formId: string,
  status: unknown,
  actor: string,
  now = nowSeconds(),
): Promise<'ok' | 'invalid' | 'not_found'> {
  if (status !== 'open' && status !== 'closed') return 'invalid'
  const form = await findForm(db, formId)
  if (!form) return 'not_found'
  const versions = await publishedVersions(db, formId)
  // Re-dated before the status changes, guarded on the status read here, so a close that repeats
  // one already made, or loses a race to another, moves nothing.
  const redates =
    form.status === status
      ? []
      : redateStatements(
          db,
          versions,
          formId,
          statusRedate(status, form.closesAt, now),
          {
            status: form.status,
            closesAt: form.closesAt,
          },
          now,
        )
  const results = await db.batch([
    ...redates,
    db
      // Opening a form that was not open starts a new round (Ezra, #225).
      .prepare(
        `UPDATE forms_forms SET status = ?1,
           round_started_at = CASE WHEN ?1 = 'open' AND status <> 'open' THEN ?3
                                   ELSE round_started_at END
         WHERE id = ?2 AND live_version IS NOT NULL`,
      )
      .bind(status, formId, now),
    db
      .prepare(
        `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
         SELECT ?, ?, ?, ?, 'forms_forms', ?, ?
         WHERE EXISTS (SELECT 1 FROM forms_forms WHERE id = ? AND status = ?)`,
      )
      .bind(
        crypto.randomUUID(),
        now,
        actor,
        status === 'open' ? 'open_form' : 'close_form',
        formId,
        auditLogDeleteAfter(now),
        formId,
        status,
      ),
  ])
  return (results[redates.length]?.meta.changes ?? 0) === 1 ? 'ok' : 'not_found'
}

/** The latest a form may open or close, from now: a window further out is a mistake, not a plan. */
export const WINDOW_LIMIT_SECONDS = 2 * 366 * 24 * 60 * 60
/** The largest response cap a form may set. */
export const RESPONSE_CAP_MAX = 100_000

export type WindowError =
  'not_found' | 'invalid' | 'closes_before_opens' | 'closes_in_past' | 'cap_below_count' | 'changed'

const whenOrNull = (value: unknown, now: number): number | null | undefined => {
  if (value === null) return null
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) return undefined
  return Math.abs(value - now) <= WINDOW_LIMIT_SECONDS ? value : undefined
}

/**
 * Sets when a form opens and closes, and how many responses it takes (SRV-06, #225), from
 * `{ opensAt, closesAt, responseCap }`: Unix seconds or `null`, and a whole number or `null`. Every
 * field must be given, so a missing one is never read as "remove". Each is checked here, and the
 * table's own CHECKs stand behind them. The closing time is also the backstop the retention rule
 * counts from (`deleteAfterFor`, D-12), so it must be in the future: to close a form now, close it.
 * A cap below the number of responses the form has received is refused. Writes `set_form_window`
 * once for each accepted call, even one that repeats the values already set. A save that another
 * changed the closing time under is refused as `changed`, so the caller reads the form again.
 * While the round is running, its responses dated from the old closing time are re-dated from the
 * new one. A window set after the round ended starts the next round.
 */
export async function setWindow(
  db: D1Database,
  formId: string,
  input: Record<string, unknown>,
  actor: string,
  now = nowSeconds(),
): Promise<{ ok: true } | { ok: false; error: WindowError }> {
  const opensAt = whenOrNull(input.opensAt, now)
  const closesAt = whenOrNull(input.closesAt, now)
  const cap =
    input.responseCap === null
      ? null
      : Number.isSafeInteger(input.responseCap) &&
          (input.responseCap as number) >= 1 &&
          (input.responseCap as number) <= RESPONSE_CAP_MAX
        ? (input.responseCap as number)
        : undefined
  if (opensAt === undefined || closesAt === undefined || cap === undefined)
    return { ok: false, error: 'invalid' }
  if (opensAt !== null && closesAt !== null && closesAt <= opensAt)
    return { ok: false, error: 'closes_before_opens' }
  if (closesAt !== null && closesAt <= now) return { ok: false, error: 'closes_in_past' }
  const form = await findForm(db, formId)
  if (!form) return { ok: false, error: 'not_found' }
  if (cap !== null && cap < form.responseCount) return { ok: false, error: 'cap_below_count' }
  const versions = await publishedVersions(db, formId)
  // A round still running moves with its closing time. Once it has ended, by closing or by its
  // closing time passing, a new window is for the next round, and the finished round's responses
  // keep their dates (Ezra, #225). So a window set after the round ended starts the next round,
  // as opening a closed form does. Matching on the date alone isn't enough: `addMonths` clamps to
  // the month's end, so two different closes can give the same date.
  const roundRunning = form.status === 'open' && (form.closesAt === null || form.closesAt > now)
  const [changed] = await db.batch([
    // The count guard keeps a response that arrived since the read from breaking the cap's CHECK.
    // The closing-time guard refuses a save that another one beat, so the dates always follow the
    // closing time that stands (Theo, #225).
    db
      .prepare(
        `UPDATE forms_forms SET opens_at = ?1, closes_at = ?2, response_cap = ?3,
           round_started_at = CASE WHEN ?6 THEN round_started_at ELSE ?7 END
         WHERE id = ?4 AND (?3 IS NULL OR response_count <= ?3) AND closes_at IS ?5`,
      )
      .bind(opensAt, closesAt, cap, formId, form.closesAt, roundRunning ? 1 : 0, now),
    db
      .prepare(
        `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
         SELECT ?, ?, ?, 'set_form_window', 'forms_forms', ?, ? WHERE changes() = 1`,
      )
      .bind(crypto.randomUUID(), now, actor, formId, auditLogDeleteAfter(now)),
    // The closing time is the round-close backstop: re-date what was kept under the old one (Ezra).
    ...(roundRunning
      ? redateStatements(
          db,
          versions,
          formId,
          { from: form.closesAt, to: closesAt },
          { status: 'open', closesAt },
          now,
        )
      : []),
  ])
  if ((changed?.meta.changes ?? 0) === 1) return { ok: true }
  const after = await findForm(db, formId)
  return {
    ok: false,
    error: after && after.closesAt !== form.closesAt ? 'changed' : 'cap_below_count',
  }
}
