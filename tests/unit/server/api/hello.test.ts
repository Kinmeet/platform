import { env } from 'cloudflare:test'
import { createApp, createRouter, toWebHandler } from 'h3'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import adminAccess from '../../../../server/middleware/10.admin-sign-in'
import helloHandler from '../../../../server/api/admin/hello.get'
import { storeResponse } from '../../../../server/forms/responses'
import { createForm, findForm, liveVersion } from '../../../../server/forms/store'
import { sayHello, sayHelloSettings } from '../../../../shared/forms/seeds/say-hello'
import type { P4Role } from '../../../../shared/privacy/roles'
import { EDITOR, addOtherApprover, openForm, sampleSlug } from '../../helpers/forms-v2'
import { SEALING_ENV, sealedDb } from '../../helpers/sealed-db'
import { AUTH_ENV, cookie, signedIn } from '../utils/auth/signed-in'

// GET /api/admin/hello, behind the real admin middleware. Made-up test data only.
const ORIGIN = 'https://kinmeet-staging.kinmeet.workers.dev'

function app() {
  const router = createRouter()
  router.get('/api/admin/hello', helloHandler)
  const instance = createApp()
  instance.use(adminAccess)
  instance.use(router)
  return toWebHandler(instance)
}

async function get(query: string, roles: P4Role[] | null, more: Record<string, unknown> = {}) {
  const headers: Record<string, string> = { Origin: ORIGIN }
  if (roles) headers.Cookie = cookie(await signedIn(env.DB, { roles }))
  const response = await app()(new Request(`${ORIGIN}/api/admin/hello${query}`, { headers }), {
    cloudflare: {
      env: {
        DB: env.DB,
        SITE_ORIGIN: ORIGIN,
        KINMEET_ENV: 'staging',
        ...SEALING_ENV,
        ...AUTH_ENV,
        ...more,
      },
    },
  })
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

beforeAll(async () => {
  await addOtherApprover(env.DB)
})

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM forms_responses').run()
})

async function helloWithMessage() {
  const made = await openForm(env.DB, { definition: sayHello, settings: sayHelloSettings })
  const form = (await findForm(env.DB, made.id))!
  const version = (await liveVersion(env.DB, form))!
  await storeResponse(await sealedDb(env.DB), form, version, {
    submissionId: crypto.randomUUID(),
    locale: 'en-GB',
    answers: {
      call_name: 'Sample Otter',
      respondent: 'sample.otter@example.org',
      message: 'Is there a meet near me?',
    } as never,
  })
  return made
}

describe('GET /api/admin/hello', () => {
  it('gives the central team the overview, with names and the start of each message', async () => {
    const made = await helloWithMessage()
    const { status, body } = await get(`?form=${made.id}`, ['central_team'])
    expect(status).toBe(200)
    expect(body.forms).toContainEqual({
      id: made.id,
      slug: made.slug,
      status: 'open',
      liveVersion: 1,
    })
    expect(body).toMatchObject({
      ok: true,
      form: made.id,
      overview: { waiting: 1, kept: 1, repliedTotal: 0, show: 'waiting' },
      setup: null,
      can: { reply: true, delete: false, handOver: true, changeForm: false, openClose: false },
    })
    const overview = body.overview as { messages: Record<string, unknown>[] }
    expect(overview.messages[0]).toMatchObject({
      callName: 'Sample Otter',
      preview: 'Is there a meet near me?',
    })
    // The reply address is never in the list.
    expect(JSON.stringify(body)).not.toContain('example.org')
  })

  it('offers the secretary every action', async () => {
    const made = await helloWithMessage()
    const { body } = await get(`?show=all&form=${made.id}`, ['secretary'])
    expect(body.can).toEqual({
      reply: true,
      delete: true,
      handOver: true,
      changeForm: true,
      openClose: true,
    })
    expect((body.overview as { show: string }).show).toBe('all')
  })

  it('refuses someone who may not read responses, and anyone signed out', async () => {
    await helloWithMessage()
    expect((await get('', ['treasurer'])).status).toBe(403)
    expect((await get('', null)).status).toBe(401)
  })

  it('shows nothing to a reader the form does not name', async () => {
    await helloWithMessage()
    // The chair may read responses, but say hello names only the central team and the secretary.
    const { status, body } = await get('', ['chair'])
    expect(status).toBe(200)
    expect(body).toMatchObject({ forms: [], form: null, overview: null })
  })

  // The only unpublished say hello form in this file, so it is the one named.
  it('names an unpublished say hello form to someone who may set it up', async () => {
    const created = await createForm(
      env.DB,
      { slug: sampleSlug(), settings: sayHelloSettings },
      EDITOR,
    )
    expect(created.ok).toBe(true)
    const id = created.ok ? created.id : ''
    expect((await get('', ['secretary'])).body).toMatchObject({ setup: id })
    expect((await get('', ['central_team'])).body).toMatchObject({ setup: null })
  })

  it('reads nothing without the data keys', async () => {
    await helloWithMessage()
    const { status } = await get('', ['central_team'], { DATA_KEY: undefined })
    expect(status).toBe(503)
  })
})
