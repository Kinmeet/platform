import { defineEventHandler, getQuery, sendRedirect } from 'h3'
import { identityStoreFromEnv } from '../identity/store'
import { SIGN_IN_PAGE, lookUpActor } from '../utils/admin/guard'
import { authConfig, authEnv } from '../utils/auth/config'
import { safeNext } from '../utils/auth/flow'
import { sessionToken } from '../utils/auth/sessions'

/**
 * Someone already signed in who opens /sign-in goes straight on: to `?next=` if it is somewhere
 * a sign-in may come back to (`safeNext`: an admin page or a registered app's sign-in request),
 * otherwise to /admin. Only a page load with a session cookie and no `?problem=`, which the page
 * must show. The check is the full sign-in lookup an admin page runs, so an ended, suspended or
 * unknown session is not let through: it stays on the sign-in page. Fails open to the page: no
 * sign-in set up, no database or an error shows the page as before.
 */
export default defineEventHandler(async (event) => {
  if (event.method !== 'GET' || event.path.split('?')[0] !== SIGN_IN_PAGE) return
  if (!sessionToken(event)) return
  const query = getQuery(event)
  if (query.problem !== undefined) return
  try {
    const env = authEnv(event)
    if (!env.DB) return
    const found = await lookUpActor(event, {
      db: env.DB,
      config: authConfig(env),
      store: await identityStoreFromEnv(env),
    })
    if (found.status !== 'ok') return
    return sendRedirect(event, safeNext(query.next), 303)
  } catch {
    console.error(JSON.stringify({ code: 'signed_in_sign_in_failed' }))
  }
})
