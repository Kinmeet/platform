import type { H3Event } from 'h3'
import { createError, getRouterParam } from 'h3'
import type { Permission } from '../../shared/auth/permissions'
import { requirePermission, type Actor } from '../utils/auth/actor'
import { useDb } from '../utils/db/env'
import { findPurpose } from '../../shared/privacy/purposes'
import { nowSeconds } from '../utils/retention'
import { mayRead } from './responses'
import { isConflicted } from './reviews'
import { sealedDbFromEvent, type SealedDb } from './sealing'
import {
  findForm,
  liveVersion,
  usableLiveVersion,
  versionById,
  type StoredForm,
  type StoredVersion,
} from './store'

/**
 * The form a response route acts on, once the person is allowed to: they hold the permission,
 * and one of the P4 roles the form's live version names as its readers. Anyone else gets the same
 * 404 as for a form that does not exist, so the list of forms is not given away.
 *
 * A live version its purpose no longer allows is closed to reading, moving and events until it
 * is published again. `stillAllowed` is for passing a response to safeguarding and deleting it,
 * which must go on working (SG6, and a person's request to delete): a reader of the version whose
 * role the purpose still allows as a reader may do those (Ezra, #180).
 */
export async function readableForm(
  event: H3Event,
  permission: Permission,
  { stillAllowed = false }: { stillAllowed?: boolean } = {},
): Promise<{ actor: Actor; form: StoredForm; live: StoredVersion }> {
  const actor = requirePermission(event, permission)
  const db = useDb(event)
  const form = await findForm(db, getRouterParam(event, 'id') ?? '')
  let live = form ? await usableLiveVersion(db, form) : null
  if (form && !live && stillAllowed) {
    const stored = await liveVersion(db, form)
    const purpose = stored ? findPurpose(stored.settings.purpose) : undefined
    const allowed = (purpose?.readers ?? []) as readonly string[]
    const reader = (role: string) =>
      allowed.includes(role) && (stored?.settings.readers as readonly string[]).includes(role)
    if (stored && actor.roles.some(reader)) live = stored
  }
  if (!form || !live || !mayRead(live, actor.roles)) {
    throw createError({ statusCode: 404, data: { ok: false, error: 'not_found' } })
  }
  return { actor, form, live }
}

/** A refusal with a code, never a sentence. */
export function refuse(status: number, error: string): never {
  throw createError({ statusCode: status, data: { ok: false, error } })
}

/**
 * The database with the keys for its sealed columns (ADR-0015). Without `DATA_KEY` or
 * `BLIND_INDEX_KEY` the route answers 503 and reads or stores nothing.
 */
export async function useSealedDb(event: H3Event): Promise<SealedDb> {
  const sdb = await sealedDbFromEvent(event, useDb(event))
  if (!sdb) refuse(503, 'unavailable')
  return sdb
}

/**
 * The response a route names, on this form, with the version it was given on. A response past its
 * deletion date is not found, though the daily job has not deleted it yet (SRV-10, #226). A reader who has
 * declared a conflict of interest on it is refused, whatever else they hold (#173).
 */
export async function responseOf(
  event: H3Event,
  form: StoredForm,
  actor: Actor,
): Promise<{ id: string; version: StoredVersion }> {
  const db = useDb(event)
  const id = getRouterParam(event, 'rid') ?? ''
  const row = await db
    .prepare(
      `SELECT version_id FROM forms_responses WHERE id = ? AND form_id = ? AND delete_after > ?`,
    )
    .bind(id, form.id, nowSeconds())
    .first<{ version_id: string }>()
  const version = row ? await versionById(db, row.version_id) : null
  if (!version) refuse(404, 'not_found')
  if (await isConflicted(db, id, actor.id)) refuse(403, 'conflicted')
  return { id, version }
}
