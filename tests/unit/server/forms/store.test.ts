import { env } from 'cloudflare:test'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  deleteResponse,
  listResponses,
  moveResponse,
  readResponse,
  recordEvent,
  storeResponse,
} from '../../../../server/forms/responses'
import {
  approve,
  createForm,
  findForm,
  liveVersion,
  requestPublish,
  saveDraft,
  setStatus,
  withdraw,
  workingVersion,
} from '../../../../server/forms/store'
import { deleteExpiredRows } from '../../../../server/utils/db/deletion'
import { addMonths } from '../../../../server/utils/retention'
import type { Definition } from '../../../../shared/forms/engine'
import type { FormSettings } from '../../../../shared/forms/policy'
import {
  trusteeApplication,
  trusteeApplicationSettings,
} from '../../../../shared/forms/seeds/trustee-application'
import {
  EDITOR,
  SECOND,
  addOtherApprover,
  openForm,
  sampleSlug,
  trusteeAnswers,
} from '../../helpers/forms-v2'
import { sealedDb } from '../../helpers/sealed-db'
import { isSealed, open } from '../../../../server/crypto/envelope'
import { addressIndex, addressPlace } from '../../../../server/forms/sealing'

// The ADR-0011 forms store and responses (#173), on the test database the migrations made.
// Made-up test data only.

const NOW = Math.floor(Date.now() / 1000)

/** A short form with no sensitive wording, so publishing it needs no second person. */
const plain: Definition = {
  format: 1,
  pages: [
    {
      id: 'p1',
      title: 'Your message',
      items: [
        {
          kind: 'question',
          id: 'name',
          key: 'name',
          type: 'text.short',
          label: 'What should we call you?',
          required: true,
          dataClass: 'personal',
        },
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
const plainSettings: FormSettings = {
  purpose: 'say_hello',
  readers: ['central_team'],
  audience: 'anyone',
}

async function countOf(sql: string, ...binds: unknown[]) {
  const row = await env.DB.prepare(sql)
    .bind(...binds)
    .first<{ n: number }>()
  return row?.n ?? 0
}

const auditCount = (action: string, target: string) =>
  countOf(`SELECT count(*) AS n FROM audit_log WHERE action = ? AND target_id = ?`, action, target)

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM forms_responses').run()
})

// Someone besides the people acting below holds forms.approve_second, so the second-person rule
// applies throughout this file. The only-approver exception is tested in approve-alone.test.ts.
beforeAll(async () => {
  await addOtherApprover(env.DB)
})

describe('creating forms', () => {
  it('refuses a reserved, malformed or taken address, and bad settings', async () => {
    expect(await createForm(env.DB, { slug: 'admin', settings: plainSettings }, EDITOR)).toEqual({
      ok: false,
      error: 'slug_invalid',
    })
    // A volunteer role's slug is no longer reserved here (ADR-0020): a form made with it is the
    // role's application. The trustee's is already made, by migration 0011.
    expect(await createForm(env.DB, { slug: 'trustee', settings: plainSettings }, EDITOR)).toEqual({
      ok: false,
      error: 'slug_taken',
    })
    expect(await createForm(env.DB, { slug: 'Bad Slug', settings: plainSettings }, EDITOR)).toEqual(
      { ok: false, error: 'slug_invalid' },
    )
    const slug = sampleSlug()
    expect((await createForm(env.DB, { slug, settings: plainSettings }, EDITOR)).ok).toBe(true)
    expect(await createForm(env.DB, { slug, settings: plainSettings }, EDITOR)).toEqual({
      ok: false,
      error: 'slug_taken',
    })
    expect(
      await createForm(
        env.DB,
        { slug: sampleSlug(), settings: { ...plainSettings, purpose: 'made_up' } },
        EDITOR,
      ),
    ).toEqual({ ok: false, error: 'settings_invalid' })
  })

  it('starts with a blank draft and an audit entry', async () => {
    const created = await createForm(
      env.DB,
      { slug: sampleSlug(), settings: plainSettings },
      EDITOR,
    )
    if (!created.ok) throw new Error('not created')
    const draft = await workingVersion(env.DB, created.id)
    expect(draft?.state).toBe('draft')
    expect(draft?.editRevision).toBe(1)
    expect(await auditCount('create_form', created.id)).toBe(1)
  })
})

describe('drafts and publishing', () => {
  async function draftOf(definition: Definition, settings: FormSettings) {
    const created = await createForm(env.DB, { slug: sampleSlug(), settings }, EDITOR)
    if (!created.ok) throw new Error('not created')
    const saved = await saveDraft(env.DB, created.id, { revision: 1, definition, settings }, EDITOR)
    if (!saved.ok) throw new Error(saved.error)
    return { id: created.id, revision: saved.revision }
  }

  it('refuses a save from a draft someone else has saved since', async () => {
    const { id, revision } = await draftOf(plain, plainSettings)
    expect(
      await saveDraft(
        env.DB,
        id,
        { revision: revision - 1, definition: plain, settings: plainSettings },
        EDITOR,
      ),
    ).toEqual({ ok: false, error: 'changed' })
  })

  it('records everyone who saved a revision once, and nobody for a refused save (SRV-03)', async () => {
    const created = await createForm(
      env.DB,
      { slug: sampleSlug(), settings: plainSettings },
      EDITOR,
    )
    if (!created.ok) throw new Error('not created')
    const id = created.id
    const versionId = (await workingVersion(env.DB, id))!.id
    const editors = async () =>
      (
        await env.DB.prepare(
          `SELECT actor FROM forms_version_editors WHERE version_id = ? ORDER BY actor`,
        )
          .bind(versionId)
          .all<{ actor: string }>()
      ).results.map((r) => r.actor)
    // Whoever started it chose its purpose and readers.
    expect(await editors()).toEqual([EDITOR])
    const input = { definition: plain, settings: plainSettings }
    expect(await saveDraft(env.DB, id, { revision: 1, ...input }, SECOND)).toMatchObject({
      ok: true,
    })
    expect(await saveDraft(env.DB, id, { revision: 2, ...input }, SECOND)).toMatchObject({
      ok: true,
    })
    expect(
      await saveDraft(env.DB, id, { revision: 1, ...input }, 'mail:usr_testlate'),
    ).toMatchObject({ ok: false, error: 'changed' })
    expect(await editors()).toEqual([EDITOR, SECOND].sort())
    // The rows go with their version.
    await env.DB.prepare(`DELETE FROM forms_versions WHERE id = ?`).bind(versionId).run()
    expect(await editors()).toEqual([])
  })

  it('does not let anyone who saved a revision approve it, and audits a withdrawal', async () => {
    const created = await createForm(
      env.DB,
      { slug: sampleSlug(), settings: plainSettings },
      EDITOR,
    )
    if (!created.ok) throw new Error('not created')
    const saved = await saveDraft(
      env.DB,
      created.id,
      { revision: 1, definition: plain, settings: plainSettings },
      SECOND,
    )
    if (!saved.ok) throw new Error(saved.error)
    expect(await requestPublish(env.DB, created.id, saved.revision, SECOND)).toMatchObject({
      result: 'awaiting_approval',
    })
    // EDITOR neither asked nor saved last, but started the draft.
    expect(await approve(env.DB, created.id, saved.revision, EDITOR)).toEqual({
      ok: false,
      error: 'same_person',
    })
    const versionId = (await workingVersion(env.DB, created.id))!.id
    const editorsOf = () =>
      countOf(`SELECT count(*) AS n FROM forms_version_editors WHERE version_id = ?`, versionId)
    expect(await withdraw(env.DB, created.id, EDITOR, NOW)).toBe(true)
    expect(await withdraw(env.DB, created.id, EDITOR, NOW)).toBe(false)
    // Withdrawn, its editors stay on record for the next request.
    expect(await editorsOf()).toBe(2)
    expect(
      await countOf(
        `SELECT count(*) AS n FROM audit_log WHERE action = 'withdraw_form_version'
         AND target_table = 'forms_forms' AND target_id = ? AND actor = ? AND at = ?`,
        created.id,
        EDITOR,
        NOW,
      ),
    ).toBe(1)
    // Once it goes live, who saved it is no longer kept (Ezra, #254).
    const again = await requestPublish(env.DB, created.id, saved.revision + 1, SECOND)
    expect(again).toMatchObject({ result: 'awaiting_approval' })
    expect(
      await approve(env.DB, created.id, saved.revision + 1, 'mail:usr_testthird'),
    ).toMatchObject({ ok: true, result: 'published' })
    expect(await editorsOf()).toBe(0)
  })

  it('refuses a save from an editor who loaded the form before it was published', async () => {
    const { id, revision } = await draftOf(plain, plainSettings)
    expect(await requestPublish(env.DB, id, revision, EDITOR)).toMatchObject({ ok: true })
    expect(await approve(env.DB, id, revision, SECOND)).toMatchObject({ result: 'published' })
    // The editor's page still holds the draft's revision from before the publish.
    expect(
      await saveDraft(
        env.DB,
        id,
        { revision: revision - 1, definition: plain, settings: plainSettings },
        EDITOR,
      ),
    ).toEqual({ ok: false, error: 'changed' })
    const live = await liveVersion(env.DB, (await findForm(env.DB, id))!)
    // Only the first of two editors starting from the published revision gets a draft.
    const first = await saveDraft(
      env.DB,
      id,
      { revision: live!.editRevision, definition: plain, settings: plainSettings },
      EDITOR,
    )
    expect(first.ok).toBe(true)
    expect(
      await saveDraft(
        env.DB,
        id,
        { revision: live!.editRevision, definition: plain, settings: plainSettings },
        SECOND,
      ),
    ).toEqual({ ok: false, error: 'changed' })
  })

  it('refuses a draft that does not parse', async () => {
    const { id, revision } = await draftOf(plain, plainSettings)
    expect(
      await saveDraft(
        env.DB,
        id,
        { revision, definition: { format: 9 }, settings: plainSettings },
        EDITOR,
      ),
    ).toEqual({ ok: false, error: 'invalid' })
  })

  it('keeps a draft that breaks the purpose rules from being published', async () => {
    const withDate: Definition = {
      ...plain,
      pages: [
        {
          ...plain.pages[0]!,
          items: [
            ...plain.pages[0]!.items,
            {
              kind: 'question',
              id: 'born',
              key: 'born',
              type: 'date',
              label: 'Date of birth',
              dataClass: 'personal',
            },
          ],
        },
      ],
    }
    const { id, revision } = await draftOf(withDate, plainSettings)
    const result = await requestPublish(env.DB, id, revision, EDITOR)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toBe('checks_failed')
    expect((await findForm(env.DB, id))?.liveVersion).toBeNull()
  })

  it("treats both of one person's sign-ins as the same person when approving (SRV-03)", async () => {
    // A made-up person whose Kinmeet mail account is EDITOR's subject, so they can act as
    // `mail:usr_testeditor` and as `person:<id>` (#280, #282).
    const personId = `prs_${crypto.randomUUID().replaceAll('-', '')}`
    const asPerson = `person:${personId}`
    await env.DB.prepare(
      `INSERT INTO people (id, kind, oidc_sub, call_name_sealed, login_email_sealed,
         login_email_bidx, status, created_at, created_by, delete_after)
       VALUES (?, 'own_email', ?, 'e1.v1.made-up', 'e1.v1.made-up', ?, 'active', ?, 'test', ?)`,
    )
      .bind(personId, EDITOR.slice('mail:'.length), 'c'.repeat(64), NOW, NOW + 400 * 24 * 60 * 60)
      .run()
    try {
      // Saved and asked for under the mail id, approved under the platform id.
      const first = await draftOf(plain, plainSettings)
      expect(await requestPublish(env.DB, first.id, first.revision, EDITOR)).toMatchObject({
        result: 'awaiting_approval',
      })
      expect(await approve(env.DB, first.id, first.revision, asPerson)).toEqual({
        ok: false,
        error: 'same_person',
      })

      // Saved under the platform id, asked for by someone else, approved under the mail id: only
      // the editor row links them.
      const created = await createForm(
        env.DB,
        { slug: sampleSlug(), settings: plainSettings },
        asPerson,
      )
      if (!created.ok) throw new Error('not created')
      const saved = await saveDraft(
        env.DB,
        created.id,
        { revision: 1, definition: plain, settings: plainSettings },
        asPerson,
      )
      if (!saved.ok) throw new Error(saved.error)
      expect(await requestPublish(env.DB, created.id, saved.revision, SECOND)).toMatchObject({
        result: 'awaiting_approval',
      })
      expect(await approve(env.DB, created.id, saved.revision, EDITOR)).toEqual({
        ok: false,
        error: 'same_person',
      })
      // Someone who is neither still can.
      expect(await approve(env.DB, created.id, saved.revision, 'mail:usr_testthird')).toMatchObject(
        { ok: true, result: 'published' },
      )
    } finally {
      await env.DB.prepare(`DELETE FROM people WHERE id = ?`).bind(personId).run()
    }
  })

  it('publishes a new form only with a second person, who cannot be the one who asked', async () => {
    const { id, revision } = await draftOf(plain, plainSettings)
    expect(await requestPublish(env.DB, id, revision, EDITOR)).toEqual({
      ok: true,
      result: 'awaiting_approval',
    })
    expect(await auditCount('request_second_approval', id)).toBe(1)
    // Frozen while it waits.
    expect(
      await saveDraft(env.DB, id, { revision, definition: plain, settings: plainSettings }, EDITOR),
    ).toEqual({ ok: false, error: 'pending' })
    expect(await approve(env.DB, id, revision, EDITOR)).toEqual({
      ok: false,
      error: 'same_person',
    })
    expect(await approve(env.DB, id, revision, SECOND)).toEqual({
      ok: true,
      result: 'published',
      number: 1,
    })
    expect(await auditCount('approve_form_version', id)).toBe(1)
    const form = await findForm(env.DB, id)
    expect(form?.liveVersion).toBe(1)
    const row = await env.DB.prepare(
      `SELECT requested_by, approved_by, published_by FROM forms_versions WHERE form_id = ? AND number = 1`,
    )
      .bind(id)
      .first()
    // The approver publishes it; the person who asked stays on record as `requested_by`.
    expect(row).toEqual({ requested_by: EDITOR, approved_by: SECOND, published_by: SECOND })
  })

  it('publishes a wording change on its own, and a new question only with a second person', async () => {
    const { id } = await openForm(env.DB, { definition: plain, settings: plainSettings })
    const live = await liveVersion(env.DB, (await findForm(env.DB, id))!)
    const reworded: Definition = structuredClone(plain)
    reworded.pages[0]!.title = 'Say hello'
    // A first save after a publish starts from the revision that was published.
    let saved = await saveDraft(
      env.DB,
      id,
      { revision: live!.editRevision, definition: reworded, settings: plainSettings },
      EDITOR,
    )
    if (!saved.ok) throw new Error(saved.error)
    expect(await requestPublish(env.DB, id, saved.revision, EDITOR)).toEqual({
      ok: true,
      result: 'published',
      number: 2,
    })
    expect(
      await env.DB.prepare(`SELECT state FROM forms_versions WHERE id = ?`).bind(live!.id).first(),
    ).toEqual({
      state: 'superseded',
    })

    const longer: Definition = structuredClone(reworded)
    longer.pages[0]!.items.push({
      kind: 'question',
      id: 'more',
      key: 'more',
      type: 'text.short',
      label: 'Anything else?',
      dataClass: 'free-text',
    })
    saved = await saveDraft(
      env.DB,
      id,
      { revision: saved.revision, definition: longer, settings: plainSettings },
      EDITOR,
    )
    if (!saved.ok) throw new Error(saved.error)
    expect(await requestPublish(env.DB, id, saved.revision, EDITOR)).toEqual({
      ok: true,
      result: 'awaiting_approval',
    })
    // Withdrawn, it can be changed again, from a new revision.
    expect(await withdraw(env.DB, id, EDITOR)).toBe(true)
    expect((await workingVersion(env.DB, id))?.state).toBe('draft')
    expect(await approve(env.DB, id, saved.revision, SECOND)).toEqual({
      ok: false,
      error: 'not_pending',
    })
  })

  it('never lets a published version change, or be deleted', async () => {
    const { id } = await openForm(env.DB, { definition: plain, settings: plainSettings })
    const live = await liveVersion(env.DB, (await findForm(env.DB, id))!)
    await expect(
      env.DB.prepare(`UPDATE forms_versions SET definition = '{}' WHERE id = ?`)
        .bind(live!.id)
        .run(),
    ).rejects.toThrow(/forms_versions_published/)
    await expect(
      env.DB.prepare(`DELETE FROM forms_versions WHERE id = ?`).bind(live!.id).run(),
    ).rejects.toThrow(/forms_versions_published/)
  })

  it('opens and closes only a published form', async () => {
    const created = await createForm(
      env.DB,
      { slug: sampleSlug(), settings: plainSettings },
      EDITOR,
    )
    if (!created.ok) throw new Error('not created')
    expect(await setStatus(env.DB, created.id, 'open', EDITOR)).toBe('not_found')
    expect(await setStatus(env.DB, created.id, 'gone', EDITOR)).toBe('invalid')
    const { id } = await openForm(env.DB, { definition: plain, settings: plainSettings })
    expect(await setStatus(env.DB, id, 'closed', EDITOR)).toBe('ok')
    expect(await auditCount('close_form', id)).toBe(1)
  })
})

describe('responses', () => {
  async function trustee(extra: { cap?: number; closesAt?: number } = {}) {
    const made = await openForm(env.DB)
    if (extra.cap || extra.closesAt)
      await env.DB.prepare(`UPDATE forms_forms SET response_cap = ?, closes_at = ? WHERE id = ?`)
        .bind(extra.cap ?? null, extra.closesAt ?? null, made.id)
        .run()
    const form = (await findForm(env.DB, made.id))!
    const version = (await liveVersion(env.DB, form))!
    return { form, version }
  }

  const send = (
    submissionId = crypto.randomUUID(),
    answers: Record<string, unknown> = trusteeAnswers(),
  ) => ({
    submissionId,
    locale: 'en-GB' as const,
    answers: answers as never,
  })

  it('stores what the engine kept, with each answer’s data class and the address on the response', async () => {
    const { form, version } = await trustee()
    const sdb = await sealedDb(env.DB)
    expect(await storeResponse(sdb, form, version, send(), NOW)).toEqual({
      result: 'stored',
    })
    const row = await env.DB.prepare(
      `SELECT id, address, address_ciphertext, address_index, stage, locale, received_at, delete_after
       FROM forms_responses WHERE form_id = ?`,
    )
      .bind(form.id)
      .first<{
        id: string
        address: string | null
        address_ciphertext: string
        address_index: string
        stage: string
        delete_after: number
      }>()
    // The address is sealed (ADR-0015), with a blind index; the old column stays empty.
    expect(row).toMatchObject({ address: null, stage: 'received', locale: 'en-GB' })
    expect(isSealed(row!.address_ciphertext)).toBe(true)
    expect(await open(sdb.keys, addressPlace(row!.id), row!.address_ciphertext)).toBe(
      'sample.fox@example.org',
    )
    expect(row!.address_index).toBe(await addressIndex(sdb, 'Sample.Fox@example.org'))
    // Six months for a trustee application (P3), set as it is stored.
    expect(row!.delete_after).toBe(addMonths(NOW, 6))
    const { results } = await env.DB.prepare(
      `SELECT field_id, data_class FROM forms_answers WHERE response_id = ? ORDER BY field_id`,
    )
      .bind(row!.id)
      .all()
    expect(results).toEqual([
      { field_id: 'call_name', data_class: 'personal' },
      { field_id: 'connection', data_class: 'internal' },
      { field_id: 'over_18', data_class: 'internal' },
      { field_id: 'rules', data_class: 'internal' },
      { field_id: 'why', data_class: 'free-text' },
    ])
    expect((await findForm(env.DB, form.id))?.responseCount).toBe(1)
  })

  it('counts the deletion date from the close of a round when the purpose says so', async () => {
    const closesAt = NOW + 30 * 24 * 60 * 60
    const { form, version } = await trustee({ closesAt })
    await storeResponse(await sealedDb(env.DB), form, version, send(), NOW)
    expect(
      await countOf(`SELECT delete_after AS n FROM forms_responses WHERE form_id = ?`, form.id),
    ).toBe(addMonths(closesAt, 6))
  })

  it('stores a repeat of the same sending once', async () => {
    const { form, version } = await trustee()
    const id = crypto.randomUUID()
    expect(await storeResponse(await sealedDb(env.DB), form, version, send(id), NOW)).toEqual({
      result: 'stored',
    })
    expect(await storeResponse(await sealedDb(env.DB), form, version, send(id), NOW)).toEqual({
      result: 'duplicate',
    })
    expect(
      await countOf(`SELECT count(*) AS n FROM forms_responses WHERE form_id = ?`, form.id),
    ).toBe(1)
    expect((await findForm(env.DB, form.id))?.responseCount).toBe(1)
  })

  it('keeps nothing when the answers reach an ending that does not submit', async () => {
    const { form, version } = await trustee()
    const answers = { ...trusteeAnswers(), over_18: false }
    expect(
      await storeResponse(await sealedDb(env.DB), form, version, send(undefined, answers), NOW),
    ).toEqual({
      result: 'ended',
      ending: 'under_18',
    })
    expect(
      await countOf(`SELECT count(*) AS n FROM forms_responses WHERE form_id = ?`, form.id),
    ).toBe(0)
  })

  it('refuses answers that break the rules, and keeps nothing', async () => {
    const { form, version } = await trustee()
    const answers: Record<string, unknown> = { ...trusteeAnswers(), why: 'x'.repeat(2001) }
    const outcome = await storeResponse(
      await sealedDb(env.DB),
      form,
      version,
      send(undefined, answers),
      NOW,
    )
    expect(outcome.result).toBe('invalid')
    expect(
      await countOf(`SELECT count(*) AS n FROM forms_responses WHERE form_id = ?`, form.id),
    ).toBe(0)
  })

  it('keeps "Other" text only when Other is chosen', async () => {
    const withOther: Definition = {
      format: 1,
      pages: [
        {
          id: 'p1',
          title: 'About you',
          items: [
            {
              kind: 'question',
              id: 'heard',
              key: 'heard',
              type: 'choice.single',
              label: 'Where did you hear about this?',
              required: true,
              dataClass: 'internal',
              allowOther: true,
              options: [
                { id: 'friend', label: 'A friend' },
                { id: 'online', label: 'Online' },
              ],
            },
          ],
        },
      ],
    }
    const made = await openForm(env.DB, { definition: withOther })
    const form = (await findForm(env.DB, made.id))!
    const version = (await liveVersion(env.DB, form))!
    const fieldsOf = async () => {
      const { results } = await env.DB.prepare(
        `SELECT a.field_id FROM forms_answers a JOIN forms_responses r ON r.id = a.response_id
         WHERE r.form_id = ? ORDER BY a.field_id`,
      )
        .bind(form.id)
        .all<{ field_id: string }>()
      return results.map((r) => r.field_id)
    }
    const stray = { heard: 'friend', 'heard:other': 'Made-up stray text.' }
    expect(
      await storeResponse(await sealedDb(env.DB), form, version, send(undefined, stray), NOW),
    ).toEqual({
      result: 'stored',
    })
    expect(await fieldsOf()).toEqual(['heard'])
  })

  it('answers a database refusal that is not the cap as refused, not full, and keeps nothing', async () => {
    const { form, version } = await trustee()
    // A made-up CHECK failure from the database, as a new constraint might give.
    const failing = new Proxy(env.DB, {
      get(target, key) {
        if (key === 'batch')
          return async () => {
            throw new Error('D1_ERROR: CHECK constraint failed: made_up_check')
          }
        const value = Reflect.get(target, key)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
    expect(await storeResponse(await sealedDb(failing), form, version, send(), NOW)).toEqual({
      result: 'refused',
    })
    expect(
      await countOf(`SELECT count(*) AS n FROM forms_responses WHERE form_id = ?`, form.id),
    ).toBe(0)
  })

  it('takes the last place once and then refuses', async () => {
    const { form, version } = await trustee({ cap: 1 })
    expect(await storeResponse(await sealedDb(env.DB), form, version, send(), NOW)).toEqual({
      result: 'stored',
    })
    expect(await storeResponse(await sealedDb(env.DB), form, version, send(), NOW)).toEqual({
      result: 'full',
    })
    expect(
      await countOf(`SELECT count(*) AS n FROM forms_responses WHERE form_id = ?`, form.id),
    ).toBe(1)
  })

  it('moves a response on, and needs a reason and the right to decide for a decision', async () => {
    const { form, version } = await trustee()
    await storeResponse(await sealedDb(env.DB), form, version, send(), NOW)
    const {
      responses: [summary],
    } = await listResponses(env.DB, form.id, EDITOR, NOW)
    const id = summary!.id
    expect(await auditCount('view_form_responses', form.id)).toBeGreaterThanOrEqual(1)

    // Someone who may only decide cannot make an ordinary move (FE-03).
    const decideOnly = { id: SECOND, canMove: false, canDecide: true }
    expect(
      await moveResponse(
        await sealedDb(env.DB),
        version,
        id,
        { transition: 'chat', reason: null },
        decideOnly,
      ),
    ).toBe('move_needed')
    const staff = { id: EDITOR, canMove: true, canDecide: false }
    expect(
      await moveResponse(
        await sealedDb(env.DB),
        version,
        id,
        { transition: 'appoint', reason: null },
        staff,
      ),
    ).toBe('not_open')
    expect(
      await moveResponse(
        await sealedDb(env.DB),
        version,
        id,
        { transition: 'chat', reason: null },
        staff,
        NOW,
      ),
    ).toBe('moved')
    expect(
      await moveResponse(
        await sealedDb(env.DB),
        version,
        id,
        { transition: 'appoint', reason: 'Made-up.' },
        staff,
      ),
    ).toBe('decide_needed')
    const decider = { id: SECOND, canMove: true, canDecide: true }
    expect(
      await moveResponse(
        await sealedDb(env.DB),
        version,
        id,
        { transition: 'appoint', reason: ' ' },
        decider,
      ),
    ).toBe('reason_needed')
    const later = NOW + 100 * 24 * 60 * 60
    expect(
      await moveResponse(
        await sealedDb(env.DB),
        version,
        id,
        { transition: 'appoint', reason: 'Made-up reason.' },
        decider,
        later,
      ),
    ).toBe('moved')

    const detail = await readResponse(await sealedDb(env.DB), form.id, id, SECOND, later)
    expect(detail?.stage).toBe('appointed')
    expect(detail?.address).toBe('sample.fox@example.org')
    expect(detail?.answers.why).toBe('A made-up reason for a test.')
    expect(detail?.moves.map((m) => [m.transition, m.reason])).toEqual([
      ['chat', null],
      ['appoint', 'Made-up reason.'],
    ])
    expect(await auditCount('view_form_response', id)).toBe(1)
    expect(await auditCount('move_form_response', id)).toBe(2)
    const row = await env.DB.prepare(
      `SELECT decided_at, delete_after FROM forms_responses WHERE id = ?`,
    )
      .bind(id)
      .first()
    // A decision records when, but does not move the deletion date: telling the outcome does.
    expect(row).toEqual({ decided_at: later, delete_after: addMonths(NOW, 6) })
  })

  it('deletes a response with its answers and moves, and audits it once', async () => {
    const { form, version } = await trustee()
    await storeResponse(await sealedDb(env.DB), form, version, send(), NOW)
    const {
      responses: [summary],
    } = await listResponses(env.DB, form.id, EDITOR, NOW)
    await moveResponse(
      await sealedDb(env.DB),
      version,
      summary!.id,
      { transition: 'chat', reason: null },
      {
        id: EDITOR,
        canMove: true,
        canDecide: false,
      },
    )
    expect(await deleteResponse(env.DB, form.id, summary!.id, SECOND)).toBe(true)
    expect(await deleteResponse(env.DB, form.id, summary!.id, SECOND)).toBe(false)
    expect(
      await countOf(`SELECT count(*) AS n FROM forms_answers WHERE response_id = ?`, summary!.id),
    ).toBe(0)
    expect(
      await countOf(`SELECT count(*) AS n FROM forms_moves WHERE response_id = ?`, summary!.id),
    ).toBe(0)
    expect(await auditCount('delete_form_response', summary!.id)).toBe(1)
    // A made-up id leaves no trace.
    const unknown = crypto.randomUUID()
    expect(await deleteResponse(env.DB, form.id, unknown, SECOND)).toBe(false)
    expect(await auditCount('delete_form_response', unknown)).toBe(0)
  })
})

describe('the response list (SRV-10, #226)', () => {
  async function stored(n: number, at = NOW) {
    const { id } = await openForm(env.DB)
    const form = (await findForm(env.DB, id))!
    const version = (await liveVersion(env.DB, form))!
    for (let i = 0; i < n; i++)
      await storeResponse(
        await sealedDb(env.DB),
        form,
        version,
        { submissionId: crypto.randomUUID(), locale: 'en-GB', answers: trusteeAnswers() as never },
        // Two at each second, so the cursor has to tell rows apart by id as well as time.
        at + Math.floor(i / 2),
      )
    return { id }
  }

  it('hides a response past its deletion date before the job deletes it', async () => {
    const { id } = await stored(2)
    const {
      responses: [newer, older],
    } = await listResponses(env.DB, id, EDITOR, NOW)
    await env.DB.prepare(`UPDATE forms_responses SET delete_after = ? WHERE id = ?`)
      .bind(NOW + 10, older!.id)
      .run()

    const page = await listResponses(env.DB, id, EDITOR, NOW + 10)
    expect(page.responses.map((r) => r.id)).toEqual([newer!.id])
    expect(page.total).toBe(1)
    expect(await readResponse(await sealedDb(env.DB), id, older!.id, EDITOR, NOW + 10)).toBeNull()
    expect(
      await readResponse(await sealedDb(env.DB), id, older!.id, EDITOR, NOW + 9),
    ).not.toBeNull()
    // Nothing is said about a response that is not found, so no audit entry names it.
    expect(await auditCount('view_form_response', older!.id)).toBe(1)
  })

  it('pages past the limit with a cursor, and says when the last page is reached', async () => {
    const { id } = await stored(5)
    const first = await listResponses(env.DB, id, EDITOR, NOW, { limit: 2 })
    expect(first).toMatchObject({ total: 5, newer: 0 })
    expect(first.responses).toHaveLength(2)
    expect(first.next).toEqual(expect.any(String))
    const second = await listResponses(env.DB, id, EDITOR, NOW, { before: first.next, limit: 2 })
    expect(second).toMatchObject({ total: 5, newer: 2 })
    const third = await listResponses(env.DB, id, EDITOR, NOW, { before: second.next, limit: 2 })
    expect(third).toMatchObject({ total: 5, newer: 4, next: null })
    expect(third.responses).toHaveLength(1)

    const seen = [...first.responses, ...second.responses, ...third.responses]
    expect(new Set(seen.map((r) => r.id)).size).toBe(5)
    const times = seen.map((r) => r.receivedAt)
    expect(times).toEqual([...times].sort((a, b) => b - a))
    // A page that is not full is the last one.
    expect((await listResponses(env.DB, id, EDITOR, NOW)).next).toBeNull()
  })

  it('treats a cursor that is not one as the first page', async () => {
    const { id } = await stored(3)
    for (const before of ['x', '1.2.3', "1.a' OR 1=1", 7, ['1.a']]) {
      const page = await listResponses(env.DB, id, EDITOR, NOW, { before, limit: 2 })
      expect(page).toMatchObject({ total: 3, newer: 0 })
      expect(page.responses).toHaveLength(2)
    }
  })
})

describe('the response list by stage (#387)', () => {
  async function stored(n: number) {
    const { id } = await openForm(env.DB)
    const form = (await findForm(env.DB, id))!
    const version = (await liveVersion(env.DB, form))!
    for (let i = 0; i < n; i++)
      await storeResponse(
        await sealedDb(env.DB),
        form,
        version,
        { submissionId: crypto.randomUUID(), locale: 'en-GB', answers: trusteeAnswers() as never },
        NOW + Math.floor(i / 2),
      )
    return { id }
  }
  const setStage = (responseId: string, stage: string) =>
    env.DB.prepare(`UPDATE forms_responses SET stage = ? WHERE id = ?`)
      .bind(stage, responseId)
      .run()

  it('numbers responses from the oldest, and gives each its deletion date', async () => {
    const { id } = await stored(3)
    const page = await listResponses(env.DB, id, EDITOR, NOW)
    expect(page.responses.map((r) => r.number)).toEqual([3, 2, 1])
    for (const r of page.responses) expect(r.deleteAfter).toBeGreaterThan(NOW)
    const kept = await env.DB.prepare(`SELECT delete_after FROM forms_responses WHERE id = ?`)
      .bind(page.responses[0]!.id)
      .first<{ delete_after: number }>()
    expect(page.responses[0]!.deleteAfter).toBe(kept!.delete_after)
  })

  it('counts each stage, and narrows the list to one while each keeps its number', async () => {
    const { id } = await stored(4)
    const all = await listResponses(env.DB, id, EDITOR, NOW)
    const [fourth, , second] = all.responses
    await setStage(fourth!.id, 'interview')
    await setStage(second!.id, 'interview')

    const narrowed = await listResponses(env.DB, id, EDITOR, NOW, { stage: 'interview' })
    expect(narrowed.responses.map((r) => [r.id, r.number])).toEqual([
      [fourth!.id, 4],
      [second!.id, 2],
    ])
    expect(narrowed.total).toBe(2)
    expect(narrowed.stages).toEqual({ received: 2, interview: 2 })
    expect(all.stages).toEqual({ received: 4 })
  })

  it('pages within a stage', async () => {
    const { id } = await stored(5)
    const all = await listResponses(env.DB, id, EDITOR, NOW)
    for (const r of all.responses.slice(0, 3)) await setStage(r.id, 'interview')
    const first = await listResponses(env.DB, id, EDITOR, NOW, { stage: 'interview', limit: 2 })
    expect(first).toMatchObject({ total: 3, newer: 0 })
    const second = await listResponses(env.DB, id, EDITOR, NOW, {
      stage: 'interview',
      before: first.next,
      limit: 2,
    })
    expect(second).toMatchObject({ total: 3, newer: 2, next: null })
    expect(second.responses.map((r) => r.number)).toEqual([3])
  })

  it('treats a stage that is not one as no filter', async () => {
    const { id } = await stored(2)
    for (const stage of ["x' OR 1=1", '', 7, ['received'], 'a'.repeat(65)]) {
      const page = await listResponses(env.DB, id, EDITOR, NOW, { stage })
      expect(page.total).toBe(2)
    }
    expect((await listResponses(env.DB, id, EDITOR, NOW, { stage: 'nowhere' })).total).toBe(0)
  })

  it('leaves a response past its date out of the counts and the numbers', async () => {
    const { id } = await stored(3)
    const all = await listResponses(env.DB, id, EDITOR, NOW)
    const oldest = all.responses.at(-1)!
    await env.DB.prepare(`UPDATE forms_responses SET delete_after = ? WHERE id = ?`)
      .bind(NOW + 10, oldest.id)
      .run()
    const page = await listResponses(env.DB, id, EDITOR, NOW + 10)
    expect(page.responses.map((r) => r.number)).toEqual([2, 1])
    expect(page.stages).toEqual({ received: 2 })
  })
})

describe('retention (deletion job)', () => {
  it('deletes a response at its date, with its answers and moves, and leaves the others', async () => {
    const { id } = await openForm(env.DB)
    const form = (await findForm(env.DB, id))!
    const version = (await liveVersion(env.DB, form))!
    const early = {
      submissionId: crypto.randomUUID(),
      locale: 'en-GB' as const,
      answers: trusteeAnswers() as never,
    }
    const late = { ...early, submissionId: crypto.randomUUID() }
    await storeResponse(await sealedDb(env.DB), form, version, early, NOW)
    await storeResponse(await sealedDb(env.DB), form, version, late, NOW + 24 * 60 * 60)
    const {
      responses: [, older],
    } = await listResponses(env.DB, id, EDITOR, NOW)
    await moveResponse(
      await sealedDb(env.DB),
      version,
      older!.id,
      { transition: 'chat', reason: null },
      {
        id: EDITOR,
        canMove: true,
        canDecide: false,
      },
    )

    const due = addMonths(NOW, 6)
    expect((await deleteExpiredRows(env.DB, due - 1)).forms_responses).toBe(0)
    expect((await deleteExpiredRows(env.DB, due)).forms_responses).toBe(1)
    expect(await countOf(`SELECT count(*) AS n FROM forms_responses WHERE form_id = ?`, id)).toBe(1)
    expect(
      await countOf(`SELECT count(*) AS n FROM forms_answers WHERE response_id = ?`, older!.id),
    ).toBe(0)
    expect(
      await countOf(`SELECT count(*) AS n FROM forms_moves WHERE response_id = ?`, older!.id),
    ).toBe(0)
  })
})

describe('retention restarts from the event the purpose counts from', () => {
  const DAY = 24 * 60 * 60
  const sending = (answers: Record<string, unknown>) => ({
    submissionId: crypto.randomUUID(),
    locale: 'en-GB' as const,
    answers: answers as never,
  })
  const deleteAfter = (id: string) =>
    countOf(`SELECT delete_after AS n FROM forms_responses WHERE id = ?`, id)
  const remaining = (id: string) =>
    countOf(`SELECT count(*) AS n FROM forms_responses WHERE id = ?`, id)

  async function stored(definition: Definition, settings: FormSettings, answers: object) {
    const made = await openForm(env.DB, { definition, settings })
    const form = (await findForm(env.DB, made.id))!
    const version = (await liveVersion(env.DB, form))!
    expect(
      await storeResponse(await sealedDb(env.DB), form, version, sending({ ...answers }), NOW),
    ).toEqual({
      result: 'stored',
    })
    const {
      responses: [summary],
    } = await listResponses(env.DB, form.id, EDITOR, NOW)
    return { form, version, id: summary!.id }
  }

  it('keeps a say hello message 12 months from each reply, and deletes it once that is due', async () => {
    const { version, id } = await stored(plain, plainSettings, {
      name: 'Sample Person',
      message: 'A made-up message.',
    })
    expect(await deleteAfter(id)).toBe(addMonths(NOW, 12))

    const first = NOW + 300 * DAY
    expect(await recordEvent(env.DB, version, id, 'replied', EDITOR, first)).toBe('recorded')
    expect(await deleteAfter(id)).toBe(addMonths(first, 12))
    // A later reply restarts it again.
    const second = first + 60 * DAY
    expect(await recordEvent(env.DB, version, id, 'replied', EDITOR, second)).toBe('recorded')
    expect(await deleteAfter(id)).toBe(addMonths(second, 12))
    expect(await auditCount('mark_replied', id)).toBe(2)
    // The other event does not count for this purpose.
    expect(await recordEvent(env.DB, version, id, 'outcome_told', EDITOR, second)).toBe(
      'not_counted',
    )
    expect(await recordEvent(env.DB, version, id, 'anything', EDITOR, second)).toBe('not_counted')

    // Kept past the first 12 months, gone once 12 months from the last reply are up.
    expect((await deleteExpiredRows(env.DB, addMonths(NOW, 12))).forms_responses).toBe(0)
    expect(await remaining(id)).toBe(1)
    expect((await deleteExpiredRows(env.DB, addMonths(second, 12))).forms_responses).toBe(1)
    expect(await remaining(id)).toBe(0)
  })

  it('keeps an application 6 months from when the outcome is told, not from the decision', async () => {
    const { form, version, id } = await stored(
      trusteeApplication,
      trusteeApplicationSettings,
      trusteeAnswers(),
    )
    // Not told before a decision.
    expect(await recordEvent(env.DB, version, id, 'outcome_told', EDITOR, NOW)).toBe('not_decided')
    expect(await recordEvent(env.DB, version, id, 'replied', EDITOR, NOW)).toBe('not_counted')

    const decided = NOW + 30 * DAY
    const decider = { id: SECOND, canMove: true, canDecide: true }
    await moveResponse(
      await sealedDb(env.DB),
      version,
      id,
      { transition: 'chat', reason: null },
      decider,
      NOW,
    )
    expect(
      await moveResponse(
        await sealedDb(env.DB),
        version,
        id,
        { transition: 'appoint', reason: 'Made-up reason.' },
        decider,
        decided,
      ),
    ).toBe('moved')
    expect(await deleteAfter(id)).toBe(addMonths(NOW, 6))

    const told = decided + 60 * DAY
    expect(await recordEvent(env.DB, version, id, 'outcome_told', EDITOR, told)).toBe('recorded')
    expect(await deleteAfter(id)).toBe(addMonths(told, 6))
    expect(await recordEvent(env.DB, version, id, 'outcome_told', EDITOR, told + DAY)).toBe(
      'already_told',
    )
    expect(await auditCount('mark_outcome_told', id)).toBe(1)
    const detail = await readResponse(await sealedDb(env.DB), form.id, id, SECOND, told)
    expect(detail?.moves.map((m) => m.transition)).toEqual(['chat', 'appoint', '@outcome_told'])

    // Six months after the decision it is still kept; six months after telling, it goes.
    expect((await deleteExpiredRows(env.DB, addMonths(decided, 6))).forms_responses).toBe(0)
    expect((await deleteExpiredRows(env.DB, addMonths(told, 6))).forms_responses).toBe(1)
    expect(await remaining(id)).toBe(0)
  })

  it('does not restart the date on a move into a stage that ends the journey', async () => {
    const { version, id } = await stored(
      trusteeApplication,
      trusteeApplicationSettings,
      trusteeAnswers(),
    )
    expect(
      await moveResponse(
        await sealedDb(env.DB),
        version,
        id,
        { transition: 'decline_early', reason: 'Made-up reason.' },
        { id: SECOND, canMove: true, canDecide: true },
        NOW + 90 * DAY,
      ),
    ).toBe('moved')
    expect(await deleteAfter(id)).toBe(addMonths(NOW, 6))
  })
})

describe('the trustee application seed', () => {
  it('publishes under its purpose and opens', async () => {
    const { id } = await openForm(env.DB, {
      definition: trusteeApplication,
      settings: trusteeApplicationSettings,
    })
    expect((await findForm(env.DB, id))?.status).toBe('open')
  })
})
