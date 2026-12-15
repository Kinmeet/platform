// Seeds the end-to-end Worker's fresh local D1 with one made-up open form, the trustee
// application's shape at `storedFormExample` (ADR-0011, #173), so stored-form.spec.ts can load a
// real form page. Run by playwright.config.ts after the migrations, local only. Prints the SQL.
import {
  trusteeApplication,
  trusteeApplicationSettings,
} from '../../shared/forms/seeds/trustee-application'
import { storedFormExample } from '../../shared/routes'

const slug = storedFormExample.slice('/f/'.length)
const quote = (text: string) => `'${text.replaceAll("'", "''")}'`
const FORM = '00000000-0000-4000-8000-0000000f0001'
const VERSION = '00000000-0000-4000-8000-0000000f0002'
const AT = 1_790_000_000

process.stdout.write(
  [
    `INSERT INTO forms_forms (id, slug, status, live_version, created_at, created_by)
     VALUES (${quote(FORM)}, ${quote(slug)}, 'open', 1, ${AT}, 'e2e-seed');`,
    `INSERT INTO forms_versions (id, form_id, state, number, definition, settings, edited_at,
       edited_by, published_at, published_by)
     VALUES (${quote(VERSION)}, ${quote(FORM)}, 'published', 1,
       ${quote(JSON.stringify(trusteeApplication))}, ${quote(JSON.stringify(trusteeApplicationSettings))},
       ${AT}, 'e2e-seed', ${AT}, 'e2e-seed');`,
  ].join('\n') + '\n',
)
