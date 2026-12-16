import { env } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import { moveResponse, storeResponse } from '../../../../server/forms/responses'
import { findForm, liveVersion } from '../../../../server/forms/store'
import type { Definition } from '../../../../shared/forms/engine'
import { EDITOR, SECOND, openForm } from '../../helpers/forms-v2'
import { sealedDb } from '../../helpers/sealed-db'

// Two identical moves at once (M0 audit item SRV-13, #227). Each read the response in the
// same stage, but only one batch's update changed the row, so only that one may write a move row,
// an audit entry, or open and close review rounds. Made-up test data only.

const NOW = Math.floor(Date.now() / 1000)

/** Received, then a secret vote, then accepted: moving into the vote opens a review round. */
const definition: Definition = {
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
  workflow: {
    stages: [
      { key: 'received', name: 'Received', kind: 'pending' },
      {
        key: 'vote',
        name: 'Team vote',
        kind: 'in_review',
        review: {
          mode: 'vote',
          reviewers: { role: 'central_team' },
          pass: 'majority',
          quorum: 2,
          secret: true,
        },
      },
      { key: 'accepted', name: 'Accepted', kind: 'approved' },
    ],
    transitions: [
      { key: 'start', from: 'received', to: 'vote', label: 'Start the vote', who: 'staff' },
      {
        key: 'accept',
        from: 'vote',
        to: 'accepted',
        label: 'Accept',
        who: 'staff',
        needsReason: true,
      },
    ],
  },
}

async function oneResponse() {
  const made = await openForm(env.DB, {
    definition,
    settings: { purpose: 'say_hello', readers: ['central_team'], audience: 'anyone' },
  })
  const form = (await findForm(env.DB, made.id))!
  const version = (await liveVersion(env.DB, form))!
  const sdb = await sealedDb(env.DB)
  const stored = await storeResponse(
    sdb,
    form,
    version,
    {
      submissionId: crypto.randomUUID(),
      locale: 'en-GB',
      answers: { message: 'A made-up message.' } as never,
    },
    NOW,
  )
  expect(stored).toMatchObject({ result: 'stored' })
  const row = await env.DB.prepare(`SELECT id FROM forms_responses WHERE form_id = ?`)
    .bind(made.id)
    .first<{ id: string }>()
  return { version, sdb, id: row!.id }
}

/**
 * A database whose first batch lets `other` run first, so the move it belongs to read the stage
 * before `other` changed it: the race, made the same every time.
 */
function racedBy(db: D1Database, other: () => Promise<unknown>): D1Database {
  let raced = false
  return new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === 'batch')
        return async (statements: D1PreparedStatement[]) => {
          if (!raced) {
            raced = true
            await other()
          }
          return target.batch(statements)
        }
      const value = Reflect.get(target, prop, receiver)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

const count = async (sql: string, ...binds: unknown[]) =>
  (await env.DB.prepare(sql)
    .bind(...binds)
    .first<{ n: number }>())!.n

describe('two identical moves at once', () => {
  it('records one move, one audit entry and one review round', async () => {
    const { version, sdb, id } = await oneResponse()
    const move = (by: string, db = sdb.db) =>
      moveResponse(
        { ...sdb, db },
        version,
        id,
        { transition: 'start', reason: null },
        { id: by, canMove: true, canDecide: false },
        NOW,
      )

    const late = await move(
      SECOND,
      racedBy(sdb.db, () => move(EDITOR)),
    )
    expect(late).toBe('changed')

    expect(await count(`SELECT count(*) AS n FROM forms_moves WHERE response_id = ?`, id)).toBe(1)
    expect(
      await count(
        `SELECT count(*) AS n FROM audit_log WHERE action = 'move_form_response' AND target_id = ?`,
        id,
      ),
    ).toBe(1)
    const rounds = await env.DB.prepare(
      `SELECT stage, closed_at IS NULL AS open FROM forms_review_rounds WHERE response_id = ?`,
    )
      .bind(id)
      .all<{ stage: string; open: number }>()
    // One round, still open: the late move neither closed it nor opened a second.
    expect(rounds.results).toEqual([{ stage: 'vote', open: 1 }])
  })

  it('still records a move that was not raced', async () => {
    const { version, sdb, id } = await oneResponse()
    expect(
      await moveResponse(
        sdb,
        version,
        id,
        { transition: 'start', reason: null },
        { id: EDITOR, canMove: true, canDecide: false },
        NOW,
      ),
    ).toBe('moved')
    expect(await count(`SELECT count(*) AS n FROM forms_moves WHERE response_id = ?`, id)).toBe(1)
    expect(
      await count(
        `SELECT count(*) AS n FROM forms_review_rounds WHERE response_id = ? AND closed_at IS NULL`,
        id,
      ),
    ).toBe(1)
  })
})
