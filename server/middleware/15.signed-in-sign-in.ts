import { defineEventHandler, getQuery, sendRedirect } from 'h3'
import { identityStoreFromEnv } from '../identity/store'
import { SIGN_IN_PAGE, lookUpActor } from '../utils/admin/guard'
import { authConfig, authEnv } from '../utils/auth/config'
import { safeNext } from '../utils/auth/flow'
import { sessionToken } from '../utils/auth/sessions'

/**
 * Someone already signed in who opens /sign-in goes straight on: to `?next=` if it is an admin
 * page (`safeNext`), otherwise to /admin. Only a page load with a session cookie and no
 * `?problem=`, which the page must show. A `next` back to a registered app's sign-in request
 * (`/oauth/authorize`) also shows the page: the app sent the person here to sign in again
 * (`prompt=login`, `max_age`) or to switch account (/oauth/blocked), and sending them straight
 * back would skip that or go round in a circle. The check is the full sign-in lookup an admin
 * page runs, so an ended, suspended or unknown session stays on the sign-in page. Fails open to
 * the page: no sign-in set up, no database or an error shows the page as before.
 */
export default defineEventHandler(async (event) => {
  if (event.method !== 'GET' || event.path.split('?')[0] !== SIGN_IN_PAGE) return
  if (!sessionToken(event)) return
  const query = getQuery(event)
  if (query.problem !== undefined) return
  const to = safeNext(query.next)
  if (to !== '/admin' && !to.startsWith('/admin/')) return
  try {
    const env = authEnv(event)
    if (!env.DB) return
    const found = await lookUpActor(event, {
      db: env.DB,
      config: authConfig(env),
      store: await identityStoreFromEnv(env),
    })
    if (found.status !== 'ok') return
    return sendRedirect(event, to, 303)
  } catch {
    console.error(JSON.stringify({ code: 'signed_in_sign_in_failed' }))
  }
})
