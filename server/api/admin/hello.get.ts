import { defineEventHandler, getQuery } from 'h3'
import { useSealedDb } from '../../forms/access'
import { helloOverview } from '../../forms/hello'
import { mayRead } from '../../forms/responses'
import { listForms, usableLiveVersion } from '../../forms/store'
import { requirePermission } from '../../utils/auth/actor'
import { useDb } from '../../utils/db/env'
import { mailboxSenderOf } from '../../mail/outbound'

/**
 * The say hello page (the founder's choice of 16 December 2026). It needs only the right to read
 * responses, so the central team, who read and answer the messages without editing forms, can use
 * it. It lists the say hello forms this person may read (the live version has the say hello
 * purpose and names one of their roles as a reader) and gives the overview of one: the `form` asked
 * for, else the first open one, else the first. `show` is `waiting`, `replied` or `all`. The
 * overview is audited as `view_say_hello`. `setup` names a say hello form not published yet,
 * for someone who may edit it. `can` tells the screen which actions to offer; each action's own
 * route checks again. `sending` says whether replies go out from hello@ here: `live`, `capture`
 * (a test site, where nothing is really sent) or null (not set up, so replies are marked by hand).
 */
export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'submissions.read')
  const has = (permission: Parameters<typeof actor.permissions.has>[0]) =>
    actor.permissions.has(permission)
  const db = useDb(event)
  const hello = (await listForms(db)).filter((f) => f.purpose === 'say_hello')
  const readable = []
  for (const form of hello) {
    const live = await usableLiveVersion(db, form)
    if (live && live.settings.purpose === 'say_hello' && mayRead(live, actor.roles))
      readable.push(form)
  }
  const unpublished = hello.find((f) => f.liveVersion === null)
  const { form: asked, show } = getQuery(event)
  const chosen =
    readable.find((f) => f.id === asked) ?? readable.find((f) => f.status === 'open') ?? readable[0]
  return {
    ok: true,
    forms: readable.map((f) => ({
      id: f.id,
      slug: f.slug,
      status: f.status,
      liveVersion: f.liveVersion,
    })),
    form: chosen?.id ?? null,
    overview: chosen
      ? await helloOverview(await useSealedDb(event), chosen.id, actor.id, { show })
      : null,
    setup: unpublished && has('forms.edit') ? unpublished.id : null,
    sending: mailboxSenderOf(event, 'hello')?.mode ?? null,
    can: {
      reply: has('submissions.move'),
      delete: has('submissions.delete'),
      handOver: has('safeguarding.hand_over'),
      changeForm: has('forms.edit'),
      openClose: has('forms.publish'),
    },
  }
})
