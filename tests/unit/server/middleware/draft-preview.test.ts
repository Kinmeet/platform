import { env } from 'cloudflare:test'
import { createApp, defineEventHandler, toWebHandler } from 'h3'
import { describe, expect, it, vi } from 'vitest'
import draftPreview from '../../../../server/middleware/20.draft-preview'
import { draftRoutes, isDraftPath } from '../../../../shared/routes'
import { AUTH_ENV, cookie, signedIn } from '../utils/auth/signed-in'

// A signed-in admin may read a draft page; nobody else can (the founder, 16 December 2026).
// Made-up sessions only.
const ORIGIN = 'https://kinmeet-staging.kinmeet.workers.dev'

async function visit(
  path: string,
  session?: string,
  cloudflareEnv: Record<string, unknown> = { DB: env.DB, SITE_ORIGIN: ORIGIN, ...AUTH_ENV },
) {
  const app = createApp()
  app.use(draftPreview)
  app.use(defineEventHandler((event) => ({ preview: event.context.draftPreview === true })))
  const response = await toWebHandler(app)(
    new Request(`${ORIGIN}${path}`, {
      headers: session ? { Cookie: cookie(session) } : {},
    }),
    { cloudflare: { env: cloudflareEnv } },
  )
  return {
    preview: ((await response.json()) as { preview: boolean }).preview,
    robots: response.headers.get('X-Robots-Tag'),
  }
}

describe('draft page preview', () => {
  const draft = draftRoutes[0]!

  it('knows the draft paths, with or without a trailing slash or query', () => {
    expect(isDraftPath(draft)).toBe(true)
    expect(isDraftPath(`${draft}/`)).toBe(true)
    expect(isDraftPath(`${draft}?x=1`)).toBe(true)
    expect(isDraftPath('/say-hello')).toBe(false)
    expect(isDraftPath(`${draft}/more`)).toBe(false)
  })

  it('shows a draft to a signed-in admin, marked not to be indexed', async () => {
    const session = await signedIn(env.DB, { roles: ['secretary'] })
    expect(await visit(draft, session)).toEqual({ preview: true, robots: 'noindex, nofollow' })
  })

  it('keeps it hidden from visitors, unknown sessions and people with only group roles', async () => {
    expect((await visit(draft)).preview).toBe(false)
    expect((await visit(draft, 'not-a-real-session-token')).preview).toBe(false)
    // A helper's permissions are all in one local group, and a mail session can't give a group.
    const helper = await signedIn(env.DB, { roles: ['helper'], subject: 'usr_testhelper' })
    expect((await visit(draft, helper)).preview).toBe(false)
  })

  it('does nothing on other pages', async () => {
    const session = await signedIn(env.DB, { roles: ['secretary'] })
    expect(await visit('/say-hello', session)).toEqual({ preview: false, robots: null })
  })

  it('fails closed with no database, no sign-in set up, or a failing lookup', async () => {
    const session = await signedIn(env.DB, { roles: ['secretary'] })
    const none = { preview: false, robots: null }
    expect(await visit(draft, session, { SITE_ORIGIN: ORIGIN, ...AUTH_ENV })).toEqual(none)
    expect(await visit(draft, session, { DB: env.DB, SITE_ORIGIN: ORIGIN })).toEqual(none)
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = {
      prepare: () => {
        throw new Error('made-up database failure')
      },
    }
    expect(await visit(draft, session, { DB: broken, SITE_ORIGIN: ORIGIN, ...AUTH_ENV })).toEqual(
      none,
    )
    // Only a code, never a token, name or address.
    expect(logged.mock.calls.flat().join(' ')).not.toContain(session)
    logged.mockRestore()
  })
})
