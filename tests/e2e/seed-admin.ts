// Seeds the signed-in end-to-end Worker's local D1 (#192) with a made-up secretary's session, one
// made-up response to the trustee application form that seed-forms.ts adds, and a draft form
// that can't be published yet, so the admin scan can load the forms list, the builder, its
// problems and a response, a made-up local group for the groups admin (#230), and a made-up chair
// with one made-up app for the apps page. Run by playwright.config.ts after seed-forms.ts, local only. Prints
// the SQL.
import { createHash } from 'node:crypto'
import {
  trusteeApplication,
  trusteeApplicationSettings,
} from '../../shared/forms/seeds/trustee-application'
import {
  APPS_SESSION_VALUE,
  DATES_FORM,
  DRAFT_FORM,
  NO_JS_SIGN_OUT_SESSION_VALUE,
  SAMPLE_APP,
  SAMPLE_GROUP,
  SESSION_VALUE,
  SIGN_OUT_SESSION_VALUE,
} from './signed-in'

const quote = (text: string) => `'${text.replaceAll("'", "''")}'`
const now = Math.floor(Date.now() / 1000)
const HOURS_12 = 12 * 60 * 60
const FORM = '00000000-0000-4000-8000-0000000f0001'
const VERSION = '00000000-0000-4000-8000-0000000f0002'
const RESPONSE = '00000000-0000-4000-8000-0000000f0101'
const RECEIVED = now - 60 * 60
const DRAFT_VERSION = '00000000-0000-4000-8000-0000000f0006'
// Longer than the purpose allows, so the publish panel lists a problem.
const draftSettings = { ...trusteeApplicationSettings, retentionMonths: 120 }
// A draft with a date, a time and a date and time question (B27): no purpose allows dates yet, so
// it can only be seen in the builder and its preview, where the date fields are scanned.
const DATES_VERSION = '00000000-0000-4000-8000-0000000f0d02'
const datesForm = {
  format: 1,
  pages: [
    {
      id: 'p1',
      title: 'Sample dates',
      items: [
        {
          kind: 'question',
          id: 'day',
          key: 'day',
          type: 'date',
          label: 'Sample date',
          required: true,
          dataClass: 'internal',
        },
        {
          kind: 'question',
          id: 'at',
          key: 'at',
          type: 'time',
          label: 'Sample time',
          dataClass: 'internal',
        },
        {
          kind: 'question',
          id: 'when',
          key: 'when',
          type: 'datetime',
          label: 'Sample date and time',
          required: true,
          dataClass: 'internal',
          validation: [{ rule: 'minDate', value: '2026-01-01' }],
        },
      ],
    },
  ],
}

const answers: [string, string, unknown][] = [
  ['over_18', 'internal', true],
  ['connection', 'internal', 'no'],
  ['rules', 'internal', true],
  ['call_name', 'personal', 'Test Applicant'],
  ['why', 'free-text', 'A made-up reason for applying.'],
  ['experience', 'free-text', 'Made-up experience in a sample group.'],
]

// `checked_at` is set twelve hours ahead, the session's whole life, so it is never due for the
// 15-minute re-check and the made-up provider is never asked. Three sessions: the second and third
// are the ones the sign-out tests end, with and without JavaScript (#208, #249).
const session = (value: string, role = 'secretary') =>
  `INSERT INTO sessions (id_hash, subject, address, display_name, roles, amr, auth_time,
     reasserted_at, refresh_ciphertext, checked_at, created_at, expires_at)
   VALUES (${quote(createHash('sha256').update(value).digest('hex'))},
     'mail:e2e-test-organiser', 'test.organiser@example.org', 'Test Organiser',
     ${quote(JSON.stringify([role]))}, '["pwd","otp"]', ${now}, NULL, 'unused', ${now + HOURS_12}, ${now},
     ${now + HOURS_12});`

process.stdout.write(
  [
    session(SESSION_VALUE),
    session(SIGN_OUT_SESSION_VALUE),
    session(NO_JS_SIGN_OUT_SESSION_VALUE),
    session(APPS_SESSION_VALUE, 'chair'),
    // Made-up: the hash is of nothing, so no secret opens it.
    `INSERT INTO oidc_clients (id, client_id, name, redirect_uris, client_secret_hash,
       client_secret_prefix, disabled, created_by, created_at, updated_at)
     VALUES (${quote(SAMPLE_APP)}, 'kmc_e2eMadeUpSampleClient0', 'Sample Mail',
       '["https://app-test.example.org/auth/callback"]', ${quote('0'.repeat(64))}, 'kmcs_e2e0',
       0, 'e2e-seed', ${now}, ${now});`,
    `INSERT INTO forms_responses (id, submission_id, form_id, version_id, locale, address, stage,
       received_at, delete_after)
     VALUES (${quote(RESPONSE)}, ${quote(RESPONSE)}, ${quote(FORM)}, ${quote(VERSION)}, 'en-GB',
       'test.applicant@example.org', 'received', ${RECEIVED}, ${RECEIVED + 180 * 24 * 60 * 60});`,
    ...answers.map(
      ([field, cls, value]) =>
        `INSERT INTO forms_answers (response_id, field_id, data_class, value)
         VALUES (${quote(RESPONSE)}, ${quote(field)}, ${quote(cls)}, ${quote(`p0.${JSON.stringify(value)}`)});`,
    ),
    `INSERT INTO groups (id, kind, slug, name, created_at, created_by)
     VALUES (${quote(SAMPLE_GROUP)}, 'local_group', 'sample-group', 'Sample Group', ${now},
       'e2e-seed');`,
    `UPDATE forms_forms SET response_count = 1 WHERE id = ${quote(FORM)};`,
    `INSERT INTO forms_forms (id, slug, status, live_version, created_at, created_by)
     VALUES (${quote(DRAFT_FORM)}, 'sample-draft', 'draft', NULL, ${now}, 'e2e-seed');`,
    `INSERT INTO forms_versions (id, form_id, state, number, definition, settings, edited_at,
       edited_by)
     VALUES (${quote(DRAFT_VERSION)}, ${quote(DRAFT_FORM)}, 'draft', NULL,
       ${quote(JSON.stringify(trusteeApplication))}, ${quote(JSON.stringify(draftSettings))},
       ${now}, 'e2e-seed');`,
    `INSERT INTO forms_forms (id, slug, status, live_version, created_at, created_by)
     VALUES (${quote(DATES_FORM)}, 'sample-dates', 'draft', NULL, ${now}, 'e2e-seed');`,
    `INSERT INTO forms_versions (id, form_id, state, number, definition, settings, edited_at,
       edited_by)
     VALUES (${quote(DATES_VERSION)}, ${quote(DATES_FORM)}, 'draft', NULL,
       ${quote(JSON.stringify(datesForm))}, ${quote(JSON.stringify(trusteeApplicationSettings))},
       ${now}, 'e2e-seed');`,
  ].join('\n') + '\n',
)
