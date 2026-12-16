// Seeds the end-to-end Worker's fresh local D1 with made-up open forms: the trustee
// application's shape at `storedFormExample`, a short form in English and Welsh (ADR-0011,
// #173), so stored-form.spec.ts can load real form pages, and a form with a repeating group for
// css-cascade.spec.ts (#209), and a form with a check step for check-and-send.spec.ts
// (#310). Run by playwright.config.ts after the
// migrations, local only. Prints the SQL.
import {
  trusteeApplication,
  trusteeApplicationSettings,
} from '../../shared/forms/seeds/trustee-application'
import { storedFormExample } from '../../shared/routes'
import { groupForm, groupFormPath, groupFormSettings } from './group-form'
import { reviewForm, reviewFormPath, reviewFormSettings } from './review-form'
import { welshForm, welshFormPath, welshFormSettings } from './welsh-form'

const slug = storedFormExample.slice('/f/'.length)
const quote = (text: string) => `'${text.replaceAll("'", "''")}'`
const FORM = '00000000-0000-4000-8000-0000000f0001'
const VERSION = '00000000-0000-4000-8000-0000000f0002'
const AT = 1_790_000_000
const WELSH_FORM = '00000000-0000-4000-8000-0000000f0003'
const WELSH_VERSION = '00000000-0000-4000-8000-0000000f0004'
const welshSlug = welshFormPath.slice('/f/'.length)
const GROUP_FORM = '00000000-0000-4000-8000-0000000f0007'
const GROUP_VERSION = '00000000-0000-4000-8000-0000000f0008'
const groupSlug = groupFormPath.slice('/f/'.length)
const REVIEW_FORM = '00000000-0000-4000-8000-0000000f0009'
const REVIEW_VERSION = '00000000-0000-4000-8000-0000000f000a'
const reviewSlug = reviewFormPath.slice('/f/'.length)

process.stdout.write(
  [
    `INSERT INTO forms_forms (id, slug, status, live_version, created_at, created_by)
     VALUES (${quote(FORM)}, ${quote(slug)}, 'open', 1, ${AT}, 'e2e-seed');`,
    `INSERT INTO forms_versions (id, form_id, state, number, definition, settings, edited_at,
       edited_by, published_at, published_by)
     VALUES (${quote(VERSION)}, ${quote(FORM)}, 'published', 1,
       ${quote(JSON.stringify(trusteeApplication))}, ${quote(JSON.stringify(trusteeApplicationSettings))},
       ${AT}, 'e2e-seed', ${AT}, 'e2e-seed');`,
    `INSERT INTO forms_forms (id, slug, status, live_version, created_at, created_by)
     VALUES (${quote(WELSH_FORM)}, ${quote(welshSlug)}, 'open', 1, ${AT}, 'e2e-seed');`,
    `INSERT INTO forms_versions (id, form_id, state, number, definition, settings, edited_at,
       edited_by, published_at, published_by)
     VALUES (${quote(WELSH_VERSION)}, ${quote(WELSH_FORM)}, 'published', 1,
       ${quote(JSON.stringify(welshForm))}, ${quote(JSON.stringify(welshFormSettings))},
       ${AT}, 'e2e-seed', ${AT}, 'e2e-seed');`,
    `INSERT INTO forms_forms (id, slug, status, live_version, created_at, created_by)
     VALUES (${quote(GROUP_FORM)}, ${quote(groupSlug)}, 'open', 1, ${AT}, 'e2e-seed');`,
    `INSERT INTO forms_versions (id, form_id, state, number, definition, settings, edited_at,
       edited_by, published_at, published_by)
     VALUES (${quote(GROUP_VERSION)}, ${quote(GROUP_FORM)}, 'published', 1,
       ${quote(JSON.stringify(groupForm))}, ${quote(JSON.stringify(groupFormSettings))},
       ${AT}, 'e2e-seed', ${AT}, 'e2e-seed');`,
    `INSERT INTO forms_forms (id, slug, status, live_version, created_at, created_by)
     VALUES (${quote(REVIEW_FORM)}, ${quote(reviewSlug)}, 'open', 1, ${AT}, 'e2e-seed');`,
    `INSERT INTO forms_versions (id, form_id, state, number, definition, settings, edited_at,
       edited_by, published_at, published_by)
     VALUES (${quote(REVIEW_VERSION)}, ${quote(REVIEW_FORM)}, 'published', 1,
       ${quote(JSON.stringify(reviewForm))}, ${quote(JSON.stringify(reviewFormSettings))},
       ${AT}, 'e2e-seed', ${AT}, 'e2e-seed');`,
  ].join('\n') + '\n',
)
