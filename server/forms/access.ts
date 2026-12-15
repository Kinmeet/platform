import type { H3Event } from 'h3'
import { createError, getRouterParam } from 'h3'
import type { Permission } from '../../shared/auth/permissions'
import { requirePermission, type Actor } from '../utils/auth/actor'
import { useDb } from '../utils/db/env'
import { findPurpose } from '../../shared/privacy/purposes'
import { mayRead } from './responses'
import {
  findForm,
  liveVersion,
  usableLiveVersion,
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
