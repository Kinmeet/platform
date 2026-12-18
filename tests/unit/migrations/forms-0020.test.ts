import { applyD1Migrations, env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { problemsOf } from '../../../server/forms/store'
import { parseDefinition } from '../../../shared/forms/engine'
import { policyProblems } from '../../../shared/forms/policy'
import { sayHelloSettings } from '../../../shared/forms/seeds/say-hello'
import {
  trusteeApplication,
  trusteeApplicationSettings,
} from '../../../shared/forms/seeds/trustee-application'
import { sayHelloV1, trusteeApplicationV1 } from './fixtures/forms-v1'
import { sayHelloV2 } from './fixtures/forms-v2'

// Migration 0020 (#312) publishes version 2 of the two seeded forms, with the engine's check and
// send, links, headings and required messages, but only where the form is still on the version 1
// that 0011 stored. Tested on STEP_DB, which takes the migrations one at a time, so a database can
// be set up as it might be before 0020 runs. Made-up test data only.
const HELLO = '16965810-dfdb-40b3-a137-a9cc2e79392b'
const TRUSTEE = '2568c14e-88bd-44c0-b3e2-ca7655c72fc4'
const HELLO_V1 = '4af962ed-42d4-45b0-8315-f8490e2e470d'
const TRUSTEE_V1 = '4b42992d-f714-4f79-bdb2-096d9cb1f543'
const HELLO_V2 = '91f140f4-a3a7-4d83-b1c3-798286b3b0fb'
const TRUSTEE_V2 = '8d2aac26-17ee-40d2-b1b7-b08feffbfd61'

const db = () => env.STEP_DB

/** Applies the migrations whose numbers pass `keep`. */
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

async function versions(formId: string): Promise<VersionRow[]> {
  const { results } = await db()
    .prepare(
      `SELECT id, state, number, definition, settings, edited_by, published_by
       FROM forms_versions WHERE form_id = ? ORDER BY number`,
    )
    .bind(formId)
    .all<VersionRow>()
  return results
}

const liveNumber = async (formId: string) =>
  (
    await db()
      .prepare(`SELECT live_version FROM forms_forms WHERE id = ?`)
      .bind(formId)
      .first<{ live_version: number }>()
  )?.live_version

beforeEach(async () => {
  // An empty STEP_DB for each test, whatever the last one left. Newest tables first, so a
  // table is never dropped while a later one still references it.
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

describe('version 2 of the seeded forms (0020)', () => {
  it.each([
    [HELLO, HELLO_V1, HELLO_V2, sayHelloV1, sayHelloV2, sayHelloSettings],
    [
      TRUSTEE,
      TRUSTEE_V1,
      TRUSTEE_V2,
      trusteeApplicationV1,
      trusteeApplication,
      trusteeApplicationSettings,
    ],
  ] as const)(
    'publishes %s as version 2, word for word as its seed was then, and supersedes version 1',
    async (formId, v1, v2, before, def, settings) => {
      await migrate((n) => n <= '0020')
      expect(await liveNumber(formId)).toBe(2)
      const [one, two, ...rest] = await versions(formId)
      expect(rest).toEqual([])
      expect(one).toMatchObject({ id: v1, state: 'superseded', number: 1 })
      expect(JSON.parse(one!.definition)).toEqual(before)
      expect(two).toMatchObject({
        id: v2,
        state: 'published',
        number: 2,
        edited_by: 'migration',
        published_by: 'migration',
      })
      expect(JSON.parse(two!.definition)).toEqual(def)
      expect(JSON.parse(two!.settings)).toEqual(settings)
    },
  )

  it.each([
    ['say hello', sayHelloV2, sayHelloSettings],
    ['the trustee application', trusteeApplication, trusteeApplicationSettings],
  ] as const)('%s passes every check a publish makes', (_name, def, settings) => {
    expect(parseDefinition(def)).toMatchObject({ ok: true })
    expect(policyProblems(def, settings)).toEqual([])
    const problems = problemsOf(def, settings)
    expect(problems.engine.filter((p) => p.level === 'error')).toEqual([])
    expect(problems.publishable).toBe(true)
  })

  it('brings back the check and send step, the rules link and the old words', () => {
    expect(trusteeApplication.presentation?.review).toBe(true)
    const rules = trusteeApplication.pages[0]!.items.find((i) => i.id === 'rules')
    expect(rules).toMatchObject({
      heading: 'Trustee rules',
      link: {
        href: 'https://www.gov.uk/guidance/automatic-disqualification-rules-for-charity-trustees-and-charity-senior-positions',
        label: 'Read the rules on GOV.UK',
      },
    })
    expect(rules).not.toHaveProperty('help')
    for (const def of [sayHelloV2, trusteeApplication]) {
      const callName = def.pages.flatMap((p) => p.items).find((i) => i.id === 'call_name')
      expect(callName).toMatchObject({
        autocomplete: 'nickname',
        requiredMessage: 'Tell us what to call you. A community name is fine.',
      })
    }
  })

  it('leaves alone a form an admin has already published again', async () => {
    await migrate((n) => n < '0020')
    // As the store publishes: the next number, the old one superseded, the form pointed at it.
    const mine = '00000000-0000-4000-8000-00000000b001'
    await db().batch([
      db()
        .prepare(
          `INSERT INTO forms_versions (id, form_id, state, number, definition, settings,
                                       edited_at, edited_by, published_at, published_by)
           SELECT ?, form_id, 'published', 2, definition, settings, 1, 'test-admin', 1, 'test-admin'
           FROM forms_versions WHERE id = ?`,
        )
        .bind(mine, HELLO_V1),
      db().prepare(`UPDATE forms_versions SET state = 'superseded' WHERE id = ?`).bind(HELLO_V1),
      db().prepare(`UPDATE forms_forms SET live_version = 2 WHERE id = ?`).bind(HELLO),
    ])
    await migrate((n) => n === '0020')

    expect(await liveNumber(HELLO)).toBe(2)
    expect((await versions(HELLO)).map((v) => [v.id, v.state, v.number])).toEqual([
      [HELLO_V1, 'superseded', 1],
      [mine, 'published', 2],
    ])
    // The other form, still on its seed version 1, moves on.
    expect(await liveNumber(TRUSTEE)).toBe(2)
    expect((await versions(TRUSTEE)).map((v) => [v.id, v.state])).toEqual([
      [TRUSTEE_V1, 'superseded'],
      [TRUSTEE_V2, 'published'],
    ])
  })

  it('leaves a draft an admin is working on as it was', async () => {
    await migrate((n) => n < '0020')
    const draft = '00000000-0000-4000-8000-00000000b002'
    await db()
      .prepare(
        `INSERT INTO forms_versions (id, form_id, state, definition, settings, edited_at, edited_by)
         SELECT ?, form_id, 'draft', definition, settings, 1, 'test-admin'
         FROM forms_versions WHERE id = ?`,
      )
      .bind(draft, TRUSTEE_V1)
      .run()
    await migrate((n) => n === '0020')
    expect((await versions(TRUSTEE)).map((v) => [v.id, v.state])).toEqual([
      [draft, 'draft'],
      [TRUSTEE_V1, 'superseded'],
      [TRUSTEE_V2, 'published'],
    ])
  })

  it('does nothing on a database without the forms', async () => {
    // The engine's tables, but neither seeded form.
    await migrate((n) => n <= '0010')
    await migrate((n) => n === '0020')
    const { n } = (await db().prepare(`SELECT count(*) AS n FROM forms_versions`).first<{
      n: number
    }>())!
    expect(n).toBe(0)
    expect(await liveNumber(HELLO)).toBeUndefined()
    expect(await liveNumber(TRUSTEE)).toBeUndefined()
  })
})
