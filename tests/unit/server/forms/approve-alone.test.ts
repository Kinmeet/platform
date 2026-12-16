import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { anotherApproverExists } from '../../../../server/forms/approvers'
import { approve, createForm, requestPublish, saveDraft } from '../../../../server/forms/store'
import type { Definition } from '../../../../shared/forms/engine'
import type { FormSettings } from '../../../../shared/forms/policy'
import { EDITOR, SECOND, addOtherApprover, sampleSlug } from '../../helpers/forms-v2'

// The only approver approving their own form version (the founder, 16 December 2026). Each test
// starts with nobody holding forms.approve_second on the platform. Made-up data only.

const plain: Definition = {
  format: 1,
  pages: [
    {
      id: 'p1',
      title: 'Your message',
      items: [
        {
          kind: 'question',
          id: 'message',
          key: 'message',
          type: 'text.long',
          label: 'Your message',
          required: true,
          dataClass: 'free-text',
        },
      ],
    },
  ],
}
const settings: FormSettings = {
  purpose: 'say_hello',
  readers: ['central_team'],
  audience: 'anyone',
}

/** A new form, saved and asked for by EDITOR, so it waits for a second approver. */
async function pending(): Promise<{ id: string; revision: number }> {
  const created = await createForm(env.DB, { slug: sampleSlug(), settings }, EDITOR)
  if (!created.ok) throw new Error(created.error)
  const saved = await saveDraft(
    env.DB,
    created.id,
    { revision: 1, definition: plain, settings },
    EDITOR,
  )
  if (!saved.ok) throw new Error(saved.error)
  expect(await requestPublish(env.DB, created.id, saved.revision, EDITOR)).toMatchObject({
    result: 'awaiting_approval',
  })
  return { id: created.id, revision: saved.revision }
}

const audited = (action: string, id: string) =>
  env.DB.prepare(`SELECT actor FROM audit_log WHERE action = ? AND target_id = ?`)
    .bind(action, id)
    .all<{ actor: string }>()
    .then((r) => r.results.map((row) => row.actor))

beforeEach(async () => {
  await env.DB.prepare(`DELETE FROM role_assignments`).run()
  await env.DB.prepare(`DELETE FROM people`).run()
})

describe('approving alone', () => {
  it('lets the only approver approve their own version, and audits it as alone', async () => {
    const { id, revision } = await pending()
    expect(await approve(env.DB, id, revision, EDITOR)).toMatchObject({
      ok: true,
      result: 'published',
      number: 1,
    })
    expect(await audited('approve_form_version_alone', id)).toEqual([EDITOR])
    expect(await audited('approve_form_version', id)).toEqual([])
    // No second approver is on record for the version.
    expect(
      await env.DB.prepare(
        `SELECT requested_by, approved_by, published_by FROM forms_versions WHERE form_id = ? AND state = 'published'`,
      )
        .bind(id)
        .first(),
    ).toEqual({ requested_by: EDITOR, approved_by: null, published_by: EDITOR })
  })

  it('needs someone else again as soon as another person can approve', async () => {
    const { id, revision } = await pending()
    await addOtherApprover(env.DB)
    expect(await approve(env.DB, id, revision, EDITOR)).toEqual({
      ok: false,
      error: 'same_person',
    })
  })

  it('still audits a second person’s approval as a normal one', async () => {
    const { id, revision } = await pending()
    expect(await approve(env.DB, id, revision, SECOND)).toMatchObject({ result: 'published' })
    expect(await audited('approve_form_version', id)).toEqual([SECOND])
    expect(await audited('approve_form_version_alone', id)).toEqual([])
  })
})

describe('anotherApproverExists', () => {
  it('counts an active holder, but not a suspended one, an ended role or the actor', async () => {
    expect(await anotherApproverExists(env.DB, [EDITOR])).toBe(false)
    const other = await addOtherApprover(env.DB)
    expect(await anotherApproverExists(env.DB, [EDITOR])).toBe(true)
    // The same person under their platform id is not "another".
    expect(await anotherApproverExists(env.DB, [EDITOR, `person:${other}`])).toBe(false)

    await env.DB.prepare(`UPDATE people SET status = 'suspended', suspended_at = 1 WHERE id = ?`)
      .bind(other)
      .run()
    expect(await anotherApproverExists(env.DB, [EDITOR])).toBe(false)

    await env.DB.prepare(`UPDATE people SET status = 'active', suspended_at = NULL WHERE id = ?`)
      .bind(other)
      .run()
    const now = Math.floor(Date.now() / 1000)
    await env.DB.prepare(`UPDATE role_assignments SET ends_at = ? WHERE person_id = ?`)
      .bind(now - 1, other)
      .run()
    expect(await anotherApproverExists(env.DB, [EDITOR], now)).toBe(false)
  })

  it('ignores roles that cannot approve forms', async () => {
    const now = Math.floor(Date.now() / 1000)
    const other = await addOtherApprover(env.DB)
    await env.DB.prepare(`UPDATE role_assignments SET role = 'treasurer' WHERE person_id = ?`)
      .bind(other)
      .run()
    expect(await anotherApproverExists(env.DB, [EDITOR], now)).toBe(false)
  })
})
