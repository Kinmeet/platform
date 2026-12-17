import type { D1Database } from '@cloudflare/workers-types'
import {
  approve,
  createForm,
  requestPublish,
  saveDraft,
  setStatus,
  workingVersion,
} from '../../../server/forms/store'
import type { Definition } from '../../../shared/forms/engine'
import type { FormSettings } from '../../../shared/forms/policy'
import {
  trusteeApplication,
  trusteeApplicationSettings,
} from '../../../shared/forms/seeds/trustee-application'

/**
 * ADR-0011 forms for tests, made through the store as an admin would: a draft, a request to
 * publish, a second person's approval when the change needs one, then open. Made-up ids only.
 */
export const EDITOR = 'mail:usr_testeditor'
export const SECOND = 'mail:usr_testsecond'

let made = 0
export const sampleSlug = () => `sample-${Date.now().toString(36).slice(-5)}-${++made}`

export async function openForm(
  db: D1Database,
  {
    slug = sampleSlug(),
    definition = trusteeApplication,
    settings = trusteeApplicationSettings,
  }: { slug?: string; definition?: Definition; settings?: FormSettings } = {},
): Promise<{ id: string; slug: string }> {
  const created = await createForm(db, { slug, settings }, EDITOR)
  if (!created.ok) throw new Error(`createForm: ${created.error}`)
  const draft = await workingVersion(db, created.id)
  const saved = await saveDraft(
    db,
    created.id,
    { revision: draft!.editRevision, definition, settings },
    EDITOR,
  )
  if (!saved.ok) throw new Error(`saveDraft: ${saved.error}`)
  if (!saved.problems.publishable)
    throw new Error(`not publishable: ${JSON.stringify(saved.problems)}`)
  const asked = await requestPublish(db, created.id, saved.revision, EDITOR)
  if (!asked.ok) throw new Error(`requestPublish: ${asked.error}`)
  if (asked.result === 'awaiting_approval') {
    const approved = await approve(db, created.id, saved.revision, SECOND)
    if (!approved.ok) throw new Error(`approve: ${approved.error}`)
  }
  if ((await setStatus(db, created.id, 'open', EDITOR)) !== 'ok') throw new Error('setStatus')
  return { id: created.id, slug }
}

/** A complete set of made-up answers to the trustee application. */
export const trusteeAnswers = () => ({
  over_18: true,
  connection: 'no',
  rules: true,
  call_name: 'Sample Fox',
  respondent: 'Sample.Fox@example.org',
  why: 'A made-up reason for a test.',
})

/**
 * A made-up platform person holding `trustee`, so someone other than the people acting in a
 * test can give a form's second approval. Without one, the only approver may approve their own
 * version (the founder, 16 December 2026), so tests of the second-person rule add one first.
 * Writes the rows directly with dummy sealed values; nothing here opens them.
 */
export async function addOtherApprover(
  db: D1Database,
  role: 'trustee' = 'trustee',
  now = Math.floor(Date.now() / 1000),
): Promise<string> {
  const personId = `prs_${crypto.randomUUID().replaceAll('-', '')}`
  const bidx = [...crypto.getRandomValues(new Uint8Array(32))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
  await db.batch([
    db
      .prepare(
        `INSERT INTO people (id, kind, oidc_sub, call_name_sealed, login_email_sealed,
           login_email_bidx, mailbox_local, status, created_at, created_by, delete_after)
         VALUES (?, 'managed', NULL, 'e1.v1.made-up', 'e1.v1.made-up', ?, ?, 'active', ?, 'test', ?)`,
      )
      .bind(personId, bidx, `sample.${personId.slice(4, 14)}`, now, now + 400 * 24 * 60 * 60),
    db
      .prepare(
        `INSERT INTO role_assignments (id, person_id, role, starts_at, granted_by)
         VALUES (?, ?, ?, ?, 'test')`,
      )
      .bind(`ra_${crypto.randomUUID().replaceAll('-', '')}`, personId, role, now - 60),
  ])
  return personId
}
