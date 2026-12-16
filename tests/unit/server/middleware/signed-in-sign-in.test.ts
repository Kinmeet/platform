import { env } from 'cloudflare:test'
import { createApp, defineEventHandler, toWebHandler } from 'h3'
import { describe, expect, it, vi } from 'vitest'
import signedInSignIn from '../../../../server/middleware/15.signed-in-sign-in'
import { AUTH_ENV, cookie, signedIn } from '../utils/auth/signed-in'

// Someone already signed in who opens /sign-in goes straight on to the admin. Made-up sessions
// only.
const ORIGIN = 'https://kinmeet-staging.kinmeet.workers.dev'

async function visit(
  path: string,
  session?: string,
  cloudflareEnv: Record<string, unknown> = { DB: env.DB, SITE_ORIGIN: ORIGIN, ...AUTH_ENV },
) {
  const app = createApp()
  app.use(signedInSignIn)
  app.use(defineEventHandler(() => 'the sign-in page'))
  const response = await toWebHandler(app)(
    new Request(`${ORIGIN}${path}`, {
      headers: session ? { Cookie: cookie(session) } : {},
      redirect: 'manual',
    }),
    { cloudflare: { env: cloudflareEnv } },
  )
  return { status: response.status, location: response.headers.get('Location') }
}

const page = { status: 200, location: null }

describe('the sign-in page for someone already signed in', () => {
  it('sends them on to the admin', async () => {
    const session = await signedIn(env.DB, { roles: ['secretary'] })
    expect(await visit('/sign-in', session)).toEqual({ status: 303, location: '/admin' })
  })

  it('sends them on to where they were going, if that is somewhere safe', async () => {
    const session = await signedIn(env.DB, { roles: ['secretary'] })
    expect(await visit('/sign-in?next=%2Fadmin%2Fpeople', session)).toEqual({
      status: 303,
      location: '/admin/people',
    })
    for (const next of ['https://example.org/', '//example.org', '/say-hello']) {
      expect(await visit(`/sign-in?next=${encodeURIComponent(next)}`, session)).toEqual({
        status: 303,
        location: '/admin',
      })
    }
  })

  it('shows the page to visitors and to unknown or ended sessions', async () => {
    expect(await visit('/sign-in')).toEqual(page)
    expect(await visit('/sign-in', 'not-a-real-session-token')).toEqual(page)
  })

  // A registered app sends people here to sign in again (`prompt=login`, `max_age`) or to switch
  // account (/oauth/blocked). Sending a signed-in person straight back would skip the fresh
  // sign-in the app asked for, or go round in a circle, so they get the page.
  it('shows the page when a registered app sent them here to sign in again', async () => {
    const session = await signedIn(env.DB, { roles: ['secretary'] })
    const authorise = '/oauth/authorize?client_id=sample-app&response_type=code&scope=openid'
    expect(await visit(`/sign-in?next=${encodeURIComponent(authorise)}`, session)).toEqual(page)
  })

  it('shows the page when it has a problem to say, even when signed in', async () => {
    const session = await signedIn(env.DB, { roles: ['secretary'] })
    expect(await visit('/sign-in?problem=expired', session)).toEqual(page)
  })

  it('does nothing on other pages', async () => {
    const session = await signedIn(env.DB, { roles: ['secretary'] })
    expect(await visit('/sign-in-link', session)).toEqual(page)
    expect(await visit('/say-hello', session)).toEqual(page)
  })

  it('shows the page with no database, no sign-in set up, or a failing lookup', async () => {
    const session = await signedIn(env.DB, { roles: ['secretary'] })
    expect(await visit('/sign-in', session, { SITE_ORIGIN: ORIGIN, ...AUTH_ENV })).toEqual(page)
    expect(await visit('/sign-in', session, { DB: env.DB, SITE_ORIGIN: ORIGIN })).toEqual(page)
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = {
      prepare: () => {
        throw new Error('made-up database failure')
      },
    }
    expect(
      await visit('/sign-in', session, { DB: broken, SITE_ORIGIN: ORIGIN, ...AUTH_ENV }),
    ).toEqual(page)
    // Only a code, never a token, name or address.
    expect(logged.mock.calls.flat().join(' ')).not.toContain(session)
    logged.mockRestore()
  })
})
