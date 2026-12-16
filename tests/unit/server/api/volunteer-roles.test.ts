import { env } from 'cloudflare:test'
import { createApp, createRouter, toWebHandler, type EventHandler } from 'h3'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import adminAccess from '../../../../server/middleware/10.admin-sign-in'
import publicList from '../../../../server/api/roles/index.get'
import publicRole from '../../../../server/api/roles/[slug].get'
import publicForm from '../../../../server/api/f/[slug].get'
import listHandler from '../../../../server/api/admin/roles/index.get'
import createHandler from '../../../../server/api/admin/roles/index.post'
import detailHandler from '../../../../server/api/admin/roles/[id]/index.get'
import saveHandler from '../../../../server/api/admin/roles/[id]/index.put'
import statusHandler from '../../../../server/api/admin/roles/[id]/status.post'
import moveHandler from '../../../../server/api/admin/roles/[id]/move.post'
import deleteHandler from '../../../../server/api/admin/roles/[id]/delete.post'
import { bodyLimitFor } from '../../../../shared/routes'
import { RESERVED_SLUGS } from '../../../../shared/forms/settings'
import type { P4Role } from '../../../../shared/privacy/roles'
import {
  blankRoleText,
  roleProblems,
  type RoleContent,
  type RoleStatus,
  type RoleText,
} from '../../../../shared/volunteer-roles'
import { EDITOR, openForm } from '../../helpers/forms-v2'
import { createForm } from '../../../../server/forms/store'
import { sayHello, sayHelloSettings } from '../../../../shared/forms/seeds/say-hello'
import { trusteeApplicationSettings } from '../../../../shared/forms/seeds/trustee-application'
import {
  findRole,
  moveRole,
  neighbour,
  saveRole,
  setRoleStatus,
} from '../../../../server/volunteer-roles/store'
import { seededRoles } from '../../../e2e/seeded-roles'
import { SEALING_ENV } from '../../helpers/sealed-db'
import { AUTH_ENV, cookie, signedIn } from '../utils/auth/signed-in'

// Volunteer roles in D1 and their routes (ADR-0020), behind the real admin middleware, on the
// test database the migrations made. Made-up test data only.
const ORIGIN = 'https://kinmeet-staging.kinmeet.workers.dev'
const TRUSTEE_ID = '00000000-0000-4000-8000-0000000a0001'
const TREASURER_ID = '00000000-0000-4000-8000-0000000a0005'

type Reply = Record<string, unknown> & { ok?: boolean; error?: string }
type VolunteerRoleRow = { id: string; slug: string; status: RoleStatus; content: RoleContent }
const ACTOR = 'mail:usr_testorganiser'

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

function app() {
  const router = createRouter()
  const routes: [string, string, EventHandler][] = [
    ['get', '/api/roles', publicList],
    ['get', '/api/roles/:slug', publicRole],
    ['get', '/api/f/:slug', publicForm],
    ['get', '/api/admin/roles', listHandler],
    ['post', '/api/admin/roles', createHandler],
    ['get', '/api/admin/roles/:id', detailHandler],
    ['put', '/api/admin/roles/:id', saveHandler],
    ['post', '/api/admin/roles/:id/status', statusHandler],
    ['post', '/api/admin/roles/:id/move', moveHandler],
    ['post', '/api/admin/roles/:id/delete', deleteHandler],
  ]
  for (const [method, path, handler] of routes)
    (router[method as 'get'] as (path: string, handler: EventHandler) => void)(path, handler)
  const instance = createApp()
  instance.use(adminAccess)
  instance.use(router)
  return toWebHandler(instance)
}

async function call(
  method: string,
  path: string,
  { body, session }: { body?: unknown; session?: string } = {},
) {
  const headers: Record<string, string> = { Origin: ORIGIN, 'Sec-Fetch-Site': 'same-origin' }
  if (session) headers.Cookie = cookie(session)
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await app()(
    new Request(`${ORIGIN}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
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
  const text = await response.text()
  return { status: response.status, body: (text ? JSON.parse(text) : null) as Reply }
}

const secretary = (fresh = true) => signedIn(env.DB, { roles: ['secretary'], fresh })
const as = (roles: P4Role[]) => signedIn(env.DB, { roles })
let counter = 0
const sampleRoleSlug = () => `sample-role-${Date.now().toString(36)}-${counter++}`

/** A role's words with a whole page, so it can be listed and opened. */
function fullText(title: string): RoleText {
  return {
    title,
    summary: 'Help at a sample meet now and then.',
    tags: [
      { text: 'Volunteer', paid: false },
      { text: '1 person', paid: false },
    ],
    page: {
      apply: 'Apply for this sample role',
      sections: [{ heading: 'What it involves', body: 'Setting out games at a sample meet.' }],
      glance: [{ label: 'Time', value: 'An afternoon a month' }],
      next: [{ title: 'We reply within seven days', body: 'Even if it is to say we need longer.' }],
    },
  }
}

async function auditCount(action: string, id: string) {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM audit_log WHERE action = ? AND target_table = 'volunteer_roles' AND target_id = ?`,
  )
    .bind(action, id)
    .first<{ n: number }>()
  return row?.n ?? 0
}

/** Adds a draft role through the route and returns its id and revision. */
async function addRole(session: string, title = 'Sample helper', slug = sampleRoleSlug()) {
  const made = await call('POST', '/api/admin/roles', { session, body: { slug, title } })
  expect(made.status, JSON.stringify(made.body)).toBe(201)
  return { id: made.body.id as string, slug, revision: 1 }
}

async function save(session: string, id: string, revision: number, text: RoleText) {
  return call('PUT', `/api/admin/roles/${id}`, {
    session,
    body: { revision, content: { 'en-GB': text } satisfies RoleContent },
  })
}

describe('the roles migration 0029 seeds', () => {
  it('keeps the trustee open with its page and the other five as drafts', async () => {
    const list = await call('GET', '/api/roles')
    expect(list.status).toBe(200)
    expect((list.body.roles as { slug: string }[]).map((role) => role.slug)).toEqual(['trustee'])

    const trustee = await call('GET', '/api/roles/trustee')
    expect(trustee.status).toBe(200)
    const role = trustee.body.role as { title: string; page: RoleText['page'] }
    expect(role.title).toBe('Trustee')
    expect(role.page.sections.map((section) => section.heading)).toEqual([
      'What it involves',
      'What it asks',
      'What you get',
      'Good to know',
    ])
    // The founder's copy edit from #363 came across.
    expect(role.page.sections[1]?.body).toMatch(/^An evening a month for a video meeting, replying/)
    expect(role.page.glance).toHaveLength(5)
    expect(role.page.next).toHaveLength(4)

    for (const slug of [
      'treasurer',
      'safeguarding-lead',
      'artist-mark',
      'artist-illustration',
      'pilot-group-lead',
      'not-a-role',
    ])
      expect((await call('GET', `/api/roles/${slug}`)).status, slug).toBe(404)
  })

  it('gives the admin every role, drafts too, in the order the site listed them', async () => {
    const reply = await call('GET', '/api/admin/roles', { session: await secretary() })
    expect(reply.status).toBe(200)
    expect(reply.body.mayPublish).toBe(true)
    const roles = reply.body.roles as { slug: string; status: string; form: unknown }[]
    expect(roles.slice(0, 6).map((role) => [role.slug, role.status])).toEqual([
      ['trustee', 'open'],
      ['artist-mark', 'draft'],
      ['artist-illustration', 'draft'],
      ['safeguarding-lead', 'draft'],
      ['treasurer', 'draft'],
      ['pilot-group-lead', 'draft'],
    ])
    expect(roles[0]?.form).toMatchObject({ published: true })
    // Each seeded role passes the checks for where it shows, so it can be saved as it is.
    for (const role of roles as unknown as { status: RoleStatus; content: RoleContent }[])
      expect(roleProblems(role.content, role.status)).toEqual([])
    const treasurer = await call('GET', `/api/admin/roles/${TREASURER_ID}`, {
      session: await secretary(),
    })
    expect((treasurer.body.role as { content: RoleContent }).content['en-GB'].tags[3]?.text).toBe(
      'A few minutes a week',
    )
  })

  it('matches the end-to-end fixture, so the browser tests check what the database holds', async () => {
    const reply = await call('GET', '/api/admin/roles', { session: await secretary() })
    const roles = reply.body.roles as VolunteerRoleRow[]
    expect(
      roles.slice(0, 6).map(({ id, slug, status, content }) => ({
        id,
        slug,
        status,
        text: content['en-GB'],
      })),
    ).toEqual(seededRoles)
    // F3 and SG3: the treasurer and the safeguarding lead are trustees, and the cards say so.
    for (const slug of ['treasurer', 'safeguarding-lead'])
      expect(
        roles.find((role) => role.slug === slug)?.content['en-GB'].tags.map((tag) => tag.text),
        slug,
      ).toContain('A trustee role')
  })

  it('answers only the address as written, so a mixed-case one is not found', async () => {
    expect((await call('GET', '/api/roles/Trustee')).status).toBe(404)
  })
})

describe('who may manage roles', () => {
  it('refuses anyone without the permission, and a visitor who is not signed in', async () => {
    for (const roles of [['treasurer'], ['chair'], ['central_team'], ['developer']] as P4Role[][])
      expect((await call('GET', '/api/admin/roles', { session: await as(roles) })).status).toBe(403)
    expect((await call('GET', '/api/admin/roles')).status).toBe(401)
    expect(
      (
        await call('POST', '/api/admin/roles', {
          session: await as(['trustee']),
          body: { slug: sampleRoleSlug(), title: 'Sample' },
        })
      ).status,
    ).toBe(403)
  })

  it('refuses every route on one role to someone without the permission, and changes nothing', async () => {
    const { id } = await addRole(await secretary(), 'Sample untouched')
    const outsider = await as(['treasurer'])
    const routes: [string, string, unknown][] = [
      ['GET', `/api/admin/roles/${id}`, undefined],
      ['PUT', `/api/admin/roles/${id}`, { revision: 1, content: { 'en-GB': fullText('Changed') } }],
      ['POST', `/api/admin/roles/${id}/status`, { revision: 1, status: 'listed' }],
      ['POST', `/api/admin/roles/${id}/move`, { direction: 'up' }],
      ['POST', `/api/admin/roles/${id}/delete`, undefined],
    ]
    for (const [method, path, body] of routes)
      expect((await call(method, path, { session: outsider, body })).status, path).toBe(403)
    const role = await findRole(env.DB, id)
    expect(role).toMatchObject({ status: 'draft', revision: 1 })
    expect(role?.content['en-GB']?.title).toBe('Sample untouched')
  })

  it('lets a draft change without a fresh passkey, but not anything the site shows', async () => {
    const stale = await secretary(false)
    const { id } = await addRole(stale)
    expect((await save(stale, id, 1, blankRoleText('Sample renamed'))).status).toBe(200)

    const trustee = await call('GET', `/api/admin/roles/${TRUSTEE_ID}`, { session: stale })
    const { revision, content } = trustee.body.role as { revision: number; content: RoleContent }
    const changed = await save(stale, TRUSTEE_ID, revision, content['en-GB'])
    expect(changed.status).toBe(403)
    expect(changed.body.data).toMatchObject({ error: 'step_up_required' })
    const listing = await call('POST', `/api/admin/roles/${id}/status`, {
      session: stale,
      body: { revision: 2, status: 'listed' },
    })
    expect(listing.status).toBe(403)
    expect(listing.body.data).toMatchObject({ error: 'step_up_required' })
  })
})

describe('adding a role', () => {
  it('adds a draft last, with an audit entry, seen only in the admin', async () => {
    const session = await secretary()
    const { id, slug } = await addRole(session, 'Sample games lead')
    const list = (await call('GET', '/api/admin/roles', { session })).body.roles as {
      id: string
      status: string
    }[]
    expect(list.at(-1)).toMatchObject({ id, status: 'draft' })
    expect(await auditCount('create_volunteer_role', id)).toBe(1)
    expect((await call('GET', `/api/roles/${slug}`)).status).toBe(404)
    const shown = (await call('GET', '/api/roles')).body.roles as { slug: string }[]
    expect(shown.map((role) => role.slug)).not.toContain(slug)
  })

  it('refuses a bad, reserved or taken address, and a title that fails the copy checks', async () => {
    const session = await secretary()
    for (const slug of ['Bad Slug', '-x', 'x', 'a'.repeat(33), ...RESERVED_SLUGS])
      expect(
        (await call('POST', '/api/admin/roles', { session, body: { slug, title: 'Sample' } })).body,
        slug,
      ).toMatchObject({ ok: false, error: 'slug_invalid' })
    // A role and a form already there: a role never takes over someone else's form.
    const { slug: formSlug } = await openForm(env.DB)
    for (const slug of ['trustee', formSlug])
      expect(
        await call('POST', '/api/admin/roles', { session, body: { slug, title: 'Sample' } }),
        slug,
      ).toMatchObject({ status: 409, body: { error: 'slug_taken' } })
    const banned = await call('POST', '/api/admin/roles', {
      session,
      body: { slug: sampleRoleSlug(), title: 'Moot helper' },
    })
    expect(banned).toMatchObject({ status: 422, body: { error: 'checks_failed' } })
    expect(
      (
        await call('POST', '/api/admin/roles', {
          session,
          body: { slug: sampleRoleSlug(), title: '' },
        })
      ).status,
    ).toBe(422)
  })
})

describe('saving a role', () => {
  it('saves the words, bumps the revision and refuses a save over someone else', async () => {
    const session = await secretary()
    const { id } = await addRole(session)
    const first = await save(session, id, 1, fullText('Sample helper'))
    expect(first.body).toEqual({ ok: true, revision: 2 })
    expect(await auditCount('edit_volunteer_role', id)).toBe(1)
    const stale = await save(session, id, 1, fullText('Sample helper again'))
    expect(stale).toMatchObject({ status: 409, body: { error: 'changed' } })
    expect(await auditCount('edit_volunteer_role', id)).toBe(1)
  })

  it('refuses words that fail the copy checks, and says where', async () => {
    const session = await secretary()
    const { id } = await addRole(session)
    const text = fullText('Sample helper')
    text.page.sections[0]!.body = 'Help us organize the games.'
    text.tags[1]!.text = 'Moot helper'
    const reply = await save(session, id, 1, text)
    expect(reply.status).toBe(422)
    expect(reply.body.problems).toEqual(
      expect.arrayContaining([
        { locale: 'en-GB', where: 'page.sections.0.body', code: 'us_spelling' },
        { locale: 'en-GB', where: 'tags.1', code: 'banned_term' },
      ]),
    )
  })

  it('refuses words that ask for codes or card details, but lets a role mention a bank account', async () => {
    const session = await secretary()
    const { id } = await addRole(session)
    const text = fullText('Sample helper')
    text.page.sections[0]!.body = 'Co-sign for the bank account. Tell us your sort code.'
    const reply = await save(session, id, 1, text)
    expect(reply.status).toBe(422)
    expect(reply.body.problems).toEqual([
      { locale: 'en-GB', where: 'page.sections.0.body', code: 'asks_for_credentials' },
    ])
    text.page.sections[0]!.body = 'Co-sign for the bank accounts.'
    expect((await save(session, id, 1, text)).status).toBe(200)
    text.page.sections[0]!.body = 'Co-sign for the bank account, no overdraft.'
    expect((await save(session, id, 2, text)).status).toBe(200)
  })

  it.each([
    'Email us your bank account number.',
    'Send your bank account details.',
    'We need bank account numbers.',
    "Tell us your bank account's number.",
    'Bank account no. please.',
    'Tell us your bank account’s number.',
    "Send the bank accounts' details.",
    'Bank account: number.',
    'Bank account (number) please.',
    'Bank account-number please.',
    'Bank account n\u200Bumber please.',
    'Bank account ｎｕｍｂｅｒ please.',
    'Bank account username please.',
  ])('still refuses a role that asks for bank account details: %s', async (body) => {
    const session = await secretary()
    const { id } = await addRole(session)
    const text = fullText('Sample helper')
    text.page.sections[0]!.body = body
    const reply = await save(session, id, 1, text)
    expect(reply.status).toBe(422)
    expect(reply.body.problems).toEqual([
      { locale: 'en-GB', where: 'page.sections.0.body', code: 'asks_for_credentials' },
    ])
  })

  it('refuses a paid tag whose words do not say it is paid', async () => {
    const session = await secretary()
    const { id } = await addRole(session)
    const text = fullText('Sample helper')
    text.tags[0] = { text: '£20 a session', paid: true }
    expect((await save(session, id, 1, text)).body.problems).toEqual([
      { locale: 'en-GB', where: 'tags.0', code: 'paid_unsaid' },
    ])
    text.tags[0] = { text: 'Paid, £20 a session', paid: true }
    expect((await save(session, id, 1, text)).status).toBe(200)
  })

  it('refuses words in the wrong shape, or over the limits', async () => {
    const session = await secretary()
    const { id } = await addRole(session)
    for (const content of [
      null,
      { 'en-GB': { title: 'Sample' } },
      { cy: fullText('Sample') },
      { 'en-GB': { ...fullText('Sample'), extra: 1 } },
      { 'en-GB': { ...fullText('Sample'), summary: 'x'.repeat(401) } },
    ])
      expect(
        await call('PUT', `/api/admin/roles/${id}`, { session, body: { revision: 1, content } }),
      ).toMatchObject({ status: 422, body: { error: 'invalid' } })
  })

  it('never lets an open role lose its page', async () => {
    const session = await secretary()
    const trustee = (await call('GET', `/api/admin/roles/${TRUSTEE_ID}`, { session })).body
      .role as { revision: number; content: RoleContent }
    const text = structuredClone(trustee.content['en-GB'])
    text.page.next = []
    const reply = await save(session, TRUSTEE_ID, trustee.revision, text)
    expect(reply.status).toBe(422)
    expect(reply.body.problems).toEqual([{ locale: 'en-GB', where: 'page.next', code: 'required' }])
  })

  it('caps the body of a save', () => {
    expect(bodyLimitFor('PUT', `/api/admin/roles/${TRUSTEE_ID}`)).toBe(3 * 128 * 1024 + 8 * 1024)
  })
})

describe('where a role shows', () => {
  it('lists a role with a summary, and refuses one without', async () => {
    const session = await secretary()
    const { id, slug } = await addRole(session)
    const bare = await call('POST', `/api/admin/roles/${id}/status`, {
      session,
      body: { revision: 1, status: 'listed' },
    })
    expect(bare).toMatchObject({ status: 422, body: { error: 'checks_failed' } })

    await save(session, id, 1, fullText('Sample listed helper'))
    const listed = await call('POST', `/api/admin/roles/${id}/status`, {
      session,
      body: { revision: 2, status: 'listed' },
    })
    expect(listed.body).toEqual({ ok: true, revision: 3 })
    expect(await auditCount('list_volunteer_role', id)).toBe(1)
    const shown = (await call('GET', '/api/roles')).body.roles as { slug: string; status: string }[]
    expect(shown.find((role) => role.slug === slug)).toMatchObject({ status: 'listed' })
    // Listed is a card only: no page yet.
    expect((await call('GET', `/api/roles/${slug}`)).status).toBe(404)
  })

  it('opens a role only once its application form is published, then shows its page and form', async () => {
    const session = await secretary()
    const { id, slug } = await addRole(session)
    await save(session, id, 1, fullText('Sample open helper'))
    const early = await call('POST', `/api/admin/roles/${id}/status`, {
      session,
      body: { revision: 2, status: 'open' },
    })
    expect(early).toMatchObject({ status: 422, body: { error: 'form_not_ready' } })

    // Made after the role: a form may take a role's slug, and becomes its application.
    await openForm(env.DB, { slug })
    // While the role is a draft, its form is held back everywhere.
    expect((await call('GET', `/api/f/${slug}`)).status).toBe(404)

    const opened = await call('POST', `/api/admin/roles/${id}/status`, {
      session,
      body: { revision: 2, status: 'open' },
    })
    expect(opened.body).toEqual({ ok: true, revision: 3 })
    expect(await auditCount('open_volunteer_role', id)).toBe(1)
    const page = await call('GET', `/api/roles/${slug}`)
    expect(page.body.role).toMatchObject({ title: 'Sample open helper', status: 'open' })
    expect((await call('GET', `/api/f/${slug}`)).status).toBe(200)

    const back = await call('POST', `/api/admin/roles/${id}/status`, {
      session,
      body: { revision: 3, status: 'draft' },
    })
    expect(back.body).toEqual({ ok: true, revision: 4 })
    expect(await auditCount('unlist_volunteer_role', id)).toBe(1)
    expect((await call('GET', `/api/roles/${slug}`)).status).toBe(404)
    expect((await call('GET', `/api/f/${slug}`)).status).toBe(404)
  })

  it('refuses a status it does not know, or a stale revision', async () => {
    const session = await secretary()
    const { id } = await addRole(session)
    expect(
      await call('POST', `/api/admin/roles/${id}/status`, {
        session,
        body: { revision: 1, status: 'published' },
      }),
    ).toMatchObject({ status: 422, body: { error: 'invalid' } })
    expect(
      await call('POST', `/api/admin/roles/${id}/status`, {
        session,
        body: { revision: 9, status: 'draft' },
      }),
    ).toMatchObject({ status: 409, body: { error: 'changed' } })
  })
})

describe('a role that changes after the route checked it', () => {
  it('is never written: the write binds the revision and status the route saw', async () => {
    const session = await secretary()
    const { id } = await addRole(session)
    await save(session, id, 1, fullText('Sample racing helper'))
    // The route read the role as a draft, so asked for no fresh passkey...
    const checked = (await findRole(env.DB, id))!
    expect(checked).toMatchObject({ status: 'draft', revision: 2 })
    // ...then a publisher listed it before the write.
    expect(
      (
        await call('POST', `/api/admin/roles/${id}/status`, {
          session,
          body: { revision: 2, status: 'listed' },
        })
      ).body,
    ).toEqual({ ok: true, revision: 3 })
    const words = { 'en-GB': fullText('Sample changed without step-up') }
    // Neither the revision the route saw nor the one a client could predict gets through.
    for (const revision of [2, 3]) {
      expect(await saveRole(env.DB, checked, { revision, content: words }, ACTOR)).toEqual({
        ok: false,
        error: 'changed',
      })
      expect(
        await setRoleStatus(env.DB, checked, { revision, status: 'draft' }, ACTOR),
      ).toMatchObject({ ok: false })
    }
    const now = await findRole(env.DB, id)
    expect(now).toMatchObject({ status: 'listed', revision: 3 })
    expect(now?.content['en-GB']?.title).toBe('Sample racing helper')
    expect(await auditCount('edit_volunteer_role', id)).toBe(1)
    expect(await auditCount('unlist_volunteer_role', id)).toBe(0)
  })

  it('is never moved: a role listed after the check, or moved since, refuses the swap', async () => {
    const session = await secretary()
    const one = await addRole(session, 'Sample upper')
    const two = await addRole(session, 'Sample lower')
    await save(session, one.id, 1, fullText('Sample upper'))
    const pair = (await neighbour(env.DB, two.id, 'up'))!
    expect(pair.other.id).toBe(one.id)
    // The upper role goes on the site after the route decided no fresh passkey was needed.
    await call('POST', `/api/admin/roles/${one.id}/status`, {
      session,
      body: { revision: 2, status: 'listed' },
    })
    const before = [
      (await findRole(env.DB, one.id))!.position,
      (await findRole(env.DB, two.id))!.position,
    ]
    expect(await moveRole(env.DB, pair, ACTOR)).toEqual({ ok: false, error: 'changed' })
    // A pair read before someone else moved one of them is refused too, and nothing half moves.
    const stale = (await neighbour(env.DB, two.id, 'up'))!
    await env.DB.prepare(`UPDATE volunteer_roles SET position = position + 1000 WHERE id = ?`)
      .bind(two.id)
      .run()
    expect(await moveRole(env.DB, stale, ACTOR)).toEqual({ ok: false, error: 'changed' })
    await env.DB.prepare(`UPDATE volunteer_roles SET position = position - 1000 WHERE id = ?`)
      .bind(two.id)
      .run()
    expect([
      (await findRole(env.DB, one.id))!.position,
      (await findRole(env.DB, two.id))!.position,
    ]).toEqual(before)
    expect(await auditCount('move_volunteer_role', one.id)).toBe(0)
    expect(await auditCount('move_volunteer_role', two.id)).toBe(0)
  })
})

describe("a role's application form", () => {
  it('must be published, and collect for an application purpose, before the role opens', async () => {
    const session = await secretary()
    const unpublished = await addRole(session)
    await save(session, unpublished.id, 1, fullText('Sample unpublished'))
    const made = await createForm(
      env.DB,
      { slug: unpublished.slug, settings: trusteeApplicationSettings },
      EDITOR,
    )
    expect(made.ok).toBe(true)
    expect(
      await call('POST', `/api/admin/roles/${unpublished.id}/status`, {
        session,
        body: { revision: 2, status: 'open' },
      }),
    ).toMatchObject({ status: 422, body: { error: 'form_not_ready' } })

    const hello = await addRole(session)
    await save(session, hello.id, 1, fullText('Sample hello'))
    await openForm(env.DB, { slug: hello.slug, definition: sayHello, settings: sayHelloSettings })
    expect(
      await call('POST', `/api/admin/roles/${hello.id}/status`, {
        session,
        body: { revision: 2, status: 'open' },
      }),
    ).toMatchObject({ status: 422, body: { error: 'form_not_application' } })

    // A role without its page can't open, whatever its form.
    const bare = await addRole(session)
    await openForm(env.DB, { slug: bare.slug })
    expect(
      await call('POST', `/api/admin/roles/${bare.id}/status`, {
        session,
        body: { revision: 1, status: 'open' },
      }),
    ).toMatchObject({ status: 422, body: { error: 'checks_failed' } })
    for (const { id } of [unpublished, hello, bare])
      expect(await auditCount('open_volunteer_role', id)).toBe(0)
  })

  it('stays held back: a draft role with a form is not deleted', async () => {
    const session = await secretary()
    const { id, slug } = await addRole(session)
    await openForm(env.DB, { slug })
    expect((await call('GET', `/api/f/${slug}`)).status).toBe(404)
    expect(await call('POST', `/api/admin/roles/${id}/delete`, { session })).toMatchObject({
      status: 409,
      body: { error: 'form_exists' },
    })
    expect(await findRole(env.DB, id)).not.toBeNull()
    expect((await call('GET', `/api/f/${slug}`)).status).toBe(404)
    expect(await auditCount('delete_volunteer_role', id)).toBe(0)
  })
})

describe('ordering and deleting roles', () => {
  it('swaps a role with the one above it, and refuses to go past the ends', async () => {
    const session = await secretary(false)
    const one = await addRole(session, 'Sample first')
    const two = await addRole(session, 'Sample second')
    const order = async () =>
      ((await call('GET', '/api/admin/roles', { session })).body.roles as { id: string }[]).map(
        (role) => role.id,
      )
    const before = await order()
    expect(before.slice(-2)).toEqual([one.id, two.id])
    // Two drafts: nothing on the site moves, so no fresh passkey is needed.
    const moved = await call('POST', `/api/admin/roles/${two.id}/move`, {
      session,
      body: { direction: 'up' },
    })
    expect(moved.body).toEqual({ ok: true })
    expect((await order()).slice(-2)).toEqual([two.id, one.id])
    // Both roles changed place, so both have an entry.
    expect(await auditCount('move_volunteer_role', two.id)).toBe(1)
    expect(await auditCount('move_volunteer_role', one.id)).toBe(1)
    expect(
      (
        await call('POST', `/api/admin/roles/${one.id}/move`, {
          session,
          body: { direction: 'down' },
        })
      ).status,
    ).toBe(404)
    expect(
      (
        await call('POST', `/api/admin/roles/${one.id}/move`, {
          session,
          body: { direction: 'left' },
        })
      ).status,
    ).toBe(422)
    // The trustee is open, so moving the role below it changes the site.
    const second = (await order())[1]!
    expect(
      await call('POST', `/api/admin/roles/${second}/move`, { session, body: { direction: 'up' } }),
    ).toMatchObject({ status: 403, body: { data: { error: 'step_up_required' } } })
  })

  it('deletes a draft, and refuses a role the site shows', async () => {
    const session = await secretary()
    const { id } = await addRole(session)
    expect((await call('POST', `/api/admin/roles/${id}/delete`, { session })).body).toEqual({
      ok: true,
    })
    expect(await auditCount('delete_volunteer_role', id)).toBe(1)
    expect((await call('GET', `/api/admin/roles/${id}`, { session })).status).toBe(404)
    expect(await call('POST', `/api/admin/roles/${TRUSTEE_ID}/delete`, { session })).toMatchObject({
      status: 409,
      body: { error: 'not_draft' },
    })
  })
})
