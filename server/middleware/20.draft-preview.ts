import { defineEventHandler, setResponseHeader } from 'h3'
import { isDraftPath } from '../../shared/routes'
import { identityStoreFromEnv } from '../identity/store'
import { lookUpActor } from '../utils/admin/guard'
import { authConfig, authEnv } from '../utils/auth/config'
import { sessionToken } from '../utils/auth/sessions'

/**
 * Lets a signed-in admin read a draft page on the real site (the founder, 16 December 2026).
 * Everyone else still gets a 404, and nothing links to a draft. Only on a page load of a draft
 * path that carries a session cookie: the page reads `event.context.draftPreview` while it is
 * rendered on the server, shows a "Draft, not public" notice and asks not to be indexed.
 * "Admin" means a role that gives any permission across the whole network, so a helper, whose
 * permissions are all in one group, does not count. Fails closed: no sign-in set up, no session
 * or an error leaves the page a 404.
 *
 * Opening a draft page with a session cookie runs the full sign-in lookup, as an admin page does:
 * a Kinmeet mail session may be checked with mail again, and a suspended person's session ends.
 * The `X-Robots-Tag` here is for the response as a whole; `useDraftPreview` sets it again while
 * the page renders, after `@nuxtjs/robots` has set its own.
 */

export default defineEventHandler(async (event) => {
  if (event.method !== 'GET' || !isDraftPath(event.path) || !sessionToken(event)) return
  try {
    const env = authEnv(event)
    if (!env.DB) return
    const found = await lookUpActor(event, {
      db: env.DB,
      config: authConfig(env),
      store: await identityStoreFromEnv(env),
    })
    if (found.status !== 'ok' || found.actor.permissions.size === 0) return
    event.context.draftPreview = true
    setResponseHeader(event, 'X-Robots-Tag', 'noindex, nofollow')
  } catch {
    console.error(JSON.stringify({ code: 'draft_preview_failed' }))
  }
})
