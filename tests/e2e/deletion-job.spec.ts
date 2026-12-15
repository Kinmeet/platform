import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { E2E_PERSIST_DIR } from './local-d1'

// P1 Phase 1 "deletion tested": runs the real daily deletion job through the
// Worker's scheduled handler (`wrangler dev --test-scheduled`) against the
// local D1 the end-to-end server uses, and checks that it removes rows past
// their deletion date and keeps the rest, in every personal-data table.
// Made-up test data only. Times are Unix seconds, as in the schema.
// The daily cron; a unit test checks nuxt.config.ts and wrangler.jsonc agree.
const CRON = '17 3 * * *'
const PAST = 1_000_000_000 // September 2001
const FUTURE = 4_000_000_000 // 2096
const RECEIVED = PAST - 86_400
const HMAC = 'e'.repeat(64)

// `wrangler d1 execute` takes no bound parameters, so the SQL here is built
// from the constants in this file only, never from anything outside it.
function d1(sql: string): Record<string, unknown>[] {
  const output = execFileSync(
    'bunx',
    [
      'wrangler',
      'd1',
      'execute',
      'DB',
      '--local',
      '--persist-to',
      E2E_PERSIST_DIR,
      '--json',
      '--command',
      sql,
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
  )
  const results = JSON.parse(output) as { results: Record<string, unknown>[] }[]
  return results.flatMap((result) => result.results)
}

// A response to the say hello form, with one answer (ADR-0011, #173). The submission id is a
// fresh UUID, which is hex and dashes only, so it's safe in the SQL.
const formResponse = (id: string, deleteAfter: number) =>
  `INSERT INTO forms_responses (id, submission_id, form_id, version_id, locale, address, stage, received_at, delete_after)
   SELECT '${id}', '${randomUUID()}', f.id, v.id, 'en-GB', 'test.fox@example.com', 'received', ${RECEIVED}, ${deleteAfter}
   FROM forms_forms f JOIN forms_versions v ON v.form_id = f.id AND v.number = f.live_version
   WHERE f.slug = 'hello';
   INSERT INTO forms_answers (response_id, field_id, data_class, value)
   VALUES ('${id}', 'message', 'free-text', 'p0."Made-up message."')`
const emailLog = (id: string, deleteAfter: number) =>
  `INSERT INTO email_log (id, to_hmac, template_id, sent_at, delete_after)
   VALUES ('${id}', '${HMAC}', 'application_receipt', ${RECEIVED}, ${deleteAfter})`
// A made-up item in the interim safeguarding store, handed over long ago: random bytes, not a
// real record. The deletion job must never touch the store, however old an item is (#117).
const safeguardingItem = (id: string) =>
  `INSERT INTO safeguarding_items (id, key_version, iv, ciphertext, handed_over_at)
   VALUES ('${id}', 1, randomblob(12), randomblob(32), ${PAST})`
const auditEntry = (id: string, target: string, deleteAfter: number) =>
  `INSERT INTO audit_log (id, at, actor, action, target_table, target_id, delete_after)
   VALUES ('${id}', ${RECEIVED}, 'test-actor', 'view_form_response', 'forms_responses', '${target}', ${deleteAfter})`

test('the daily job deletes rows past their date and keeps the rest', async ({ request }) => {
  // Each wrangler d1 call starts its own process, so allow for a slow runner.
  test.setTimeout(90_000)
  // The kept rows stay in the local D1, so each run uses its own ids and only
  // looks at those. A repeated run (--repeat-each) would otherwise insert the
  // same ids twice (#148). The prefix is hex, so it's safe in the SQL below.
  const run = `e2e-${randomUUID().slice(0, 8)}`
  d1(
    [
      formResponse(`${run}-resp-old`, PAST),
      formResponse(`${run}-resp-new`, FUTURE),
      emailLog(`${run}-log-old`, PAST),
      emailLog(`${run}-log-new`, FUTURE),
      auditEntry(`${run}-audit-old`, `${run}-resp-old`, PAST),
      auditEntry(`${run}-audit-new`, `${run}-resp-old`, FUTURE),
      safeguardingItem(`${run}-sg`),
    ].join(';\n'),
  )

  const response = await request.get(`/__scheduled?cron=${encodeURIComponent(CRON)}`)
  expect(response.ok()).toBe(true)

  const remaining = () =>
    d1(
      `SELECT id FROM forms_responses WHERE id LIKE '${run}-%'
       UNION ALL SELECT 'answer:' || response_id FROM forms_answers WHERE response_id LIKE '${run}-%'
       UNION ALL SELECT id FROM email_log WHERE id LIKE '${run}-%'
       UNION ALL SELECT id FROM audit_log WHERE id LIKE '${run}-%'
       UNION ALL SELECT id FROM safeguarding_items WHERE id LIKE '${run}-%'`,
    )
      .map((row) => row.id)
      .sort()
  await expect
    .poll(remaining, { timeout: 20_000 })
    // The old response goes with its answer; the new one keeps its answer. The safeguarding item
    // stays, though it is older than anything deleted.
    .toEqual([
      `answer:${run}-resp-new`,
      `${run}-audit-new`,
      `${run}-log-new`,
      `${run}-resp-new`,
      `${run}-sg`,
    ])
})
