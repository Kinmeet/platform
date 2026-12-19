import { applyD1Migrations, env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { problemsOf } from '../../../server/forms/store'
import { parseDefinition } from '../../../shared/forms/engine'
import { policyProblems } from '../../../shared/forms/policy'
import { sayHello, sayHelloSettings } from '../../../shared/forms/seeds/say-hello'
import { sayHelloV2 } from './fixtures/forms-v2'

// Migration 0036 (B30) publishes version 3 of say hello, which promises no timescale: its
// introduction and its thank-you no longer say "within a week". It does this only where say hello
// is still on the version 2 that 0020 stored, so a form the founder has already edited is left
// alone. Tested on STEP_DB, which takes the migrations one at a time. Made-up test data only.
const HELLO = '16965810-dfdb-40b3-a137-a9cc2e79392b'
const HELLO_V2 = '91f140f4-a3a7-4d83-b1c3-798286b3b0fb'
const HELLO_V3 = '07c3c84d-b0eb-40d8-9d14-91c3eea702bb'

const db = () => env.STEP_DB
const migrate = (keep: (n: string) => boolean) =>
  applyD1Migrations(
    db(),
    env.TEST_DB_MIGRATIONS.filter((m) => keep(m.name.slice(0, 4))),
  )

interface VersionRow {
  id: string
  state: string
  number: number | null
  definition: string
  settings: string
  edited_by: string
  published_by: string | null
}
const versions = async (): Promise<VersionRow[]> =>
  (
    await db()
      .prepare(
        `SELECT id, state, number, definition, settings, edited_by, published_by
         FROM forms_versions WHERE form_id = ? ORDER BY number`,
      )
      .bind(HELLO)
      .all<VersionRow>()
  ).results
const liveNumber = async () =>
  (
    await db()
      .prepare(`SELECT live_version FROM forms_forms WHERE id = ?`)
      .bind(HELLO)
      .first<{ live_version: number }>()
  )?.live_version

beforeEach(async () => {
  // An empty STEP_DB for each test, newest tables first.
  const { results } = await db()
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY rowid DESC`)
    .all<{ name: string }>()
  const drop = results
    .map((r) => r.name)
    .filter((n) => !n.startsWith('_cf_') && !n.startsWith('sqlite_'))
  if (drop.length)
    await db().batch([
      db().prepare('PRAGMA defer_foreign_keys = on'),
      ...drop.map((n) => db().prepare(`DROP TABLE "${n}"`)),
    ])
})

describe('version 3 of say hello (0036)', () => {
  it('publishes version 3, word for word as its seed, and supersedes version 2', async () => {
    await migrate(() => true)
    expect(await liveNumber()).toBe(3)
    const [, two, three, ...rest] = await versions()
    expect(rest).toEqual([])
    expect(two).toMatchObject({ id: HELLO_V2, state: 'superseded', number: 2 })
    expect(JSON.parse(two!.definition)).toEqual(sayHelloV2)
    expect(three).toMatchObject({
      id: HELLO_V3,
      state: 'published',
      number: 3,
      edited_by: 'migration',
      published_by: 'migration',
    })
    expect(JSON.parse(three!.definition)).toEqual(sayHello)
    expect(JSON.parse(three!.settings)).toEqual(sayHelloSettings)
  })

  it('promises no timescale, and changes nothing else', () => {
    const words = JSON.stringify(sayHello.presentation)
    expect(words).not.toMatch(/week|days?\b/i)
    expect(sayHello.presentation?.confirmation).toBe('Thanks. Your message is with us.')
    expect(sayHello.presentation?.introduction).toBe(
      'Questions, ideas, or just curious? A real person reads every message.',
    )
    const { presentation: _a, ...rest3 } = sayHello
    const { presentation: _b, ...rest2 } = sayHelloV2
    expect(rest3).toEqual(rest2)
  })

  it('passes every check a publish makes', () => {
    expect(parseDefinition(sayHello)).toMatchObject({ ok: true })
    expect(policyProblems(sayHello, sayHelloSettings)).toEqual([])
    const problems = problemsOf(sayHello, sayHelloSettings)
    expect(problems.engine.filter((p) => p.level === 'error')).toEqual([])
    expect(problems.publishable).toBe(true)
  })

  it('leaves alone a say hello the founder has already published again', async () => {
    await migrate((n) => n < '0036')
    const mine = '00000000-0000-4000-8000-00000000b003'
    await db().batch([
      db()
        .prepare(
          `INSERT INTO forms_versions (id, form_id, state, number, definition, settings,
                                       edited_at, edited_by, published_at, published_by)
           SELECT ?, form_id, 'published', 3, definition, settings, 1, 'test-admin', 1, 'test-admin'
           FROM forms_versions WHERE id = ?`,
        )
        .bind(mine, HELLO_V2),
      db().prepare(`UPDATE forms_versions SET state = 'superseded' WHERE id = ?`).bind(HELLO_V2),
      db().prepare(`UPDATE forms_forms SET live_version = 3 WHERE id = ?`).bind(HELLO),
    ])
    await migrate((n) => n === '0036')
    expect(await liveNumber()).toBe(3)
    expect((await versions()).slice(1).map((v) => [v.id, v.state, v.number])).toEqual([
      [HELLO_V2, 'superseded', 2],
      [mine, 'published', 3],
    ])
  })

  it('leaves a draft the founder is working on as it was', async () => {
    await migrate((n) => n < '0036')
    const draft = '00000000-0000-4000-8000-00000000b004'
    await db()
      .prepare(
        `INSERT INTO forms_versions (id, form_id, state, definition, settings, edited_at, edited_by)
         SELECT ?, form_id, 'draft', definition, settings, 1, 'test-admin'
         FROM forms_versions WHERE id = ?`,
      )
      .bind(draft, HELLO_V2)
      .run()
    await migrate((n) => n === '0036')
    expect((await versions()).map((v) => [v.id, v.state])).toContainEqual([draft, 'draft'])
    expect(await liveNumber()).toBe(3)
  })

  it('does nothing on a database without say hello', async () => {
    await migrate((n) => n <= '0010')
    await migrate((n) => n === '0036')
    expect(await versions()).toEqual([])
    expect(await liveNumber()).toBeUndefined()
  })
})
