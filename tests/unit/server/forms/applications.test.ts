import { env } from 'cloudflare:test'
import { createApp, createRouter, toWebHandler } from 'h3'
import { describe, expect, it } from 'vitest'
import adminAccess from '../../../../server/middleware/10.admin-sign-in'
import handler from '../../../../server/api/admin/applications.get'
import { applicationsOverview } from '../../../../server/forms/applications'
import { createForm, findForm, liveVersion } from '../../../../server/forms/store'
import { storeResponse } from '../../../../server/forms/responses'
import type { P4Role } from '../../../../shared/privacy/roles'
import { openForm, sampleSlug, trusteeAnswers } from '../../helpers/forms-v2'
import { SEALING_ENV, sealedDb } from '../../helpers/sealed-db'
import { AUTH_ENV, cookie, signedIn } from '../utils/auth/signed-in'

// The applications page's list (#321, option A): application forms named by the volunteer role
// that shares their address (ADR-0020), and the roles with no form yet. On the test database the
// migrations made, with its seeded roles. Made-up test data only.
const ORIGIN = 'https://kinmeet-staging.kinmeet.workers.dev'
const NOW = Math.floor(Date.now() / 1000)

async function send(formId: string, receivedAt: number) {
  const form = (await findForm(env.DB, formId))!
  const version = (await liveVersion(env.DB, form))!
  const sending = {
    submissionId: crypto.randomUUID(),
    locale: 'en-GB' as const,
    answers: trusteeAnswers() as never,
  }
  expect(await storeResponse(await sealedDb(env.DB), form, version, sending, receivedAt)).toEqual({
    result: 'stored',
  })
}

describe('applicationsOverview', () => {
  it('names a form by the role with its address, and lists roles without a form', async () => {
    const before = await applicationsOverview(env.DB, NOW)
    expect(before.rolesWithoutForm.map((role) => role.title)).toContain('Treasurer')

    const treasurer = await openForm(env.DB, { slug: 'treasurer' })
    const loose = await openForm(env.DB, { slug: sampleSlug() })
    await send(treasurer.id, NOW - 86_400)
    await send(treasurer.id, NOW - 3_600)

    const after = await applicationsOverview(env.DB, NOW)
    const row = after.rows.find((r) => r.form.id === treasurer.id)!
    expect(row.role).toMatchObject({ slug: 'treasurer', title: 'Treasurer', status: 'draft' })
    expect(row.form).toMatchObject({ kept: 2, waiting: 2, newest: NOW - 3_600 })
    expect(after.rolesWithoutForm.map((role) => role.slug)).not.toContain('treasurer')

    // A form no role shares an address with is kept, unnamed, after every role's form.
    const unnamed = after.rows.find((r) => r.form.id === loose.id)!
    expect(unnamed.role).toBeNull()
    expect(unnamed.form.newest).toBeNull()
    const named = after.rows.filter((r) => r.role)
    expect(after.rows.indexOf(unnamed)).toBeGreaterThan(after.rows.indexOf(named.at(-1)!))
  })

  it('keeps a role whose address another form uses, naming that form', async () => {
    // Under ADR-0020 any form may take a role's address. A form that isn't an application still
    // isn't a row, but its role stays on the page, with the form in the way.
    const created = await createForm(
      env.DB,
      {
        slug: 'artist-mark',
        settings: { purpose: 'say_hello', readers: ['central_team'], audience: 'anyone' },
      },
      'Test Organiser',
    )
    if (!created.ok) throw new Error(created.error)
    const overview = await applicationsOverview(env.DB, NOW)
    expect(overview.rows.map((row) => row.form.id)).not.toContain(created.id)
    expect(overview.rolesWithoutForm.find((role) => role.slug === 'artist-mark')).toMatchObject({
      takenBy: created.id,
    })
    expect(
      overview.rolesWithoutForm.find((role) => role.slug === 'artist-illustration'),
    ).toMatchObject({ takenBy: null })
  })

  it('leaves out say hello and every other form that is not an application', async () => {
    const overview = await applicationsOverview(env.DB, NOW)
    const ids = overview.rows.map((row) => row.form.slug)
    expect(ids).not.toContain('hello')
  })
})

describe('GET /api/admin/applications', () => {
  async function call(roles: P4Role[]) {
    const session = await signedIn(env.DB, { roles })
    const router = createRouter()
    router.get('/api/admin/applications', handler)
    const app = createApp()
    app.use(adminAccess)
    app.use(router)
    const response = await toWebHandler(app)(
      new Request(`${ORIGIN}/api/admin/applications`, {
        headers: { Origin: ORIGIN, 'Sec-Fetch-Site': 'same-origin', Cookie: cookie(session) },
      }),
      {
        cloudflare: {
          env: {
            DB: env.DB,
            SITE_ORIGIN: ORIGIN,
            KINMEET_ENV: 'staging',
            ...SEALING_ENV,
            ...AUTH_ENV,
          },
        },
      },
    )
    return { status: response.status, body: (await response.json()) as Record<string, unknown> }
  }

  it('gives the secretary the list, and what they may do from it', async () => {
    const { status, body } = await call(['secretary'])
    expect(status).toBe(200)
    expect(body).toMatchObject({ ok: true, canCreate: true, canEditRoles: true })
    expect(Array.isArray(body.rows)).toBe(true)
  })

  it('refuses a role that may not edit forms', async () => {
    const { status, body } = await call(['treasurer'])
    expect(status).toBe(403)
    expect(body.rows).toBeUndefined()
  })
})
