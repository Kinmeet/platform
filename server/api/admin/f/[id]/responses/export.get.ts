import { defineEventHandler, setResponseHeader } from 'h3'
import { readableForm, useSealedDb } from '../../../../../forms/access'
import { exportResponses } from '../../../../../forms/responses'
import { versionById } from '../../../../../forms/store'
import { requirePermission } from '../../../../../utils/auth/actor'

/**
 * Every response to a form, with the versions they were sent on, for the screen to make a
 * spreadsheet file from (ADR-0011 phase 3d). A reader of the form who may also export, with a
 * passkey check in the last 5 minutes. The export is audited, naming the form, before anything is
 * read. Nothing here is cached.
 */
export default defineEventHandler(async (event) => {
  const { form } = await readableForm(event, 'submissions.read')
  const actor = requirePermission(event, 'submissions.export', { fresh: true })
  const sdb = await useSealedDb(event)
  const { db } = sdb
  const { responses, complete } = await exportResponses(sdb, form.id, actor.id)
  const versions: Record<string, { number: number | null; definition: unknown }> = {}
  for (const id of new Set(responses.map((r) => r.versionId))) {
    const version = await versionById(db, id)
    if (version) versions[id] = { number: version.number, definition: version.definition }
  }
  setResponseHeader(event, 'Cache-Control', 'no-store')
  return { ok: true, slug: form.slug, complete, versions, responses }
})
