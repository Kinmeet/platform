import { defineEventHandler, readBody } from 'h3'
import { readableForm, refuse, responseOf, useSealedDb } from '../../../../../../forms/access'
import { cleanReply, overReplyLimit, sendHelloReply } from '../../../../../../forms/hello-replies'
import { sameSignInIds } from '../../../../../../forms/store'
import { mailboxSenderOf } from '../../../../../../mail/outbound'

/**
 * Sends a reply to a say hello message from hello@, `{ text }`, and records it as replied
 * (ADR-0021, #396). It needs the same right as marking a reply (`submissions.move`), and somebody
 * with a conflict of interest on the message may not. Only a say hello message can be answered
 * this way, from hello@. The reply is kept, sealed, as long as the message is.
 *
 * Refusals: `422 invalid` for an empty, too long or unprintable reply, `422 not_hello` for another
 * form, `409 no_address` when the sender left no email address, `503 sending_unavailable` when
 * sending isn't set up, `429 rate_limited` after `REPLIES_PER_HOUR` replies from one person in an
 * hour, `502 send_failed` when the send fails (nothing is stored).
 */
export default defineEventHandler(async (event) => {
  const { actor, form } = await readableForm(event, 'submissions.move')
  const sdb = await useSealedDb(event)
  const { id, version } = await responseOf(event, form, actor)
  if (version.settings.purpose !== 'say_hello') refuse(422, 'not_hello')
  const body = ((await readBody(event)) ?? {}) as Record<string, unknown>
  const text = cleanReply(body.text)
  if (text === null) refuse(422, 'invalid')
  const sender = mailboxSenderOf(event, 'hello')
  if (!sender) refuse(503, 'sending_unavailable')
  if (await overReplyLimit(sdb.db, await sameSignInIds(sdb.db, actor.id)))
    refuse(429, 'rate_limited')
  const outcome = await sendHelloReply(sdb, sender, {
    version,
    responseId: id,
    actor: actor.id,
    text,
  })
  switch (outcome.result) {
    case 'sent':
      return { ok: true, id: outcome.id, captured: sender.mode === 'capture' }
    case 'no_address':
      return refuse(409, 'no_address')
    case 'send_failed':
      console.error(JSON.stringify({ code: 'reply_send_failed', reason: outcome.code }))
      return refuse(502, 'send_failed')
    default:
      return refuse(404, 'not_found')
  }
})
