// Seeds the signed-in end-to-end Worker's local D1 (#192) with a made-up secretary's session and
// one made-up response to the trustee application form that seed-forms.ts adds, so the admin
// scan can load the forms list, the builder and a response. Run by playwright.config.ts after
// seed-forms.ts, local only. Prints the SQL.
import { createHash } from 'node:crypto'
import { SESSION_VALUE } from './signed-in'

const quote = (text: string) => `'${text.replaceAll("'", "''")}'`
const now = Math.floor(Date.now() / 1000)
const HOURS_12 = 12 * 60 * 60
const FORM = '00000000-0000-4000-8000-0000000f0001'
const VERSION = '00000000-0000-4000-8000-0000000f0002'
const RESPONSE = '00000000-0000-4000-8000-0000000f0101'
const RECEIVED = now - 60 * 60

const answers: [string, string, unknown][] = [
  ['over_18', 'internal', true],
  ['connection', 'internal', 'no'],
  ['rules', 'internal', true],
  ['call_name', 'personal', 'Test Applicant'],
  ['why', 'free-text', 'A made-up reason for applying.'],
  ['experience', 'free-text', 'Made-up experience in a sample group.'],
]

process.stdout.write(
  [
    // Checked now and not due again for twelve hours, so the provider is never asked.
    `INSERT INTO sessions (id_hash, subject, address, display_name, roles, amr, auth_time,
       reasserted_at, refresh_ciphertext, checked_at, created_at, expires_at)
     VALUES (${quote(createHash('sha256').update(SESSION_VALUE).digest('hex'))},
       'mail:e2e-test-organiser', 'test.organiser@example.org', 'Test Organiser',
       '["secretary"]', '["pwd","otp"]', ${now}, NULL, 'unused', ${now + HOURS_12}, ${now},
       ${now + HOURS_12});`,
    `INSERT INTO forms_responses (id, submission_id, form_id, version_id, locale, address, stage,
       received_at, delete_after)
     VALUES (${quote(RESPONSE)}, ${quote(RESPONSE)}, ${quote(FORM)}, ${quote(VERSION)}, 'en-GB',
       'test.applicant@example.org', 'received', ${RECEIVED}, ${RECEIVED + 180 * 24 * 60 * 60});`,
    ...answers.map(
      ([field, cls, value]) =>
        `INSERT INTO forms_answers (response_id, field_id, data_class, value)
         VALUES (${quote(RESPONSE)}, ${quote(field)}, ${quote(cls)}, ${quote(JSON.stringify(value))});`,
    ),
    `UPDATE forms_forms SET response_count = 1 WHERE id = ${quote(FORM)};`,
  ].join('\n') + '\n',
)
