import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import {
  CLAIM_SECONDS,
  REPLY_MAX,
  cleanReply,
  helloReplyEmail,
  mailOf,
  sendHelloReply,
} from '../../../../server/forms/hello-replies'
import {
  captureSender,
  type MailBindingMessage,
  type MailboxSender,
} from '../../../../server/mail/outbound'
import {
  deleteResponse,
  handoverContent,
  readResponse,
  recordEvent,
  storeResponse,
} from '../../../../server/forms/responses'
import { handOverResponse } from '../../../../server/safeguarding/handover'
import { storeFromEnv } from '../../../../server/safeguarding/store'
import { makeTestKey } from '../safeguarding/test-key'
import { findForm, liveVersion } from '../../../../server/forms/store'
import { resealForms } from '../../../../server/forms/sealing'
import { deleteExpiredRows } from '../../../../server/utils/db/deletion'
import { addMonths } from '../../../../server/utils/retention'
import { sayHello, sayHelloSettings } from '../../../../shared/forms/seeds/say-hello'
import { EDITOR, addOtherApprover, openForm } from '../../helpers/forms-v2'
import { sealedDb } from '../../helpers/sealed-db'

// Replying to a say hello message from hello@ (ADR-0022, #396), on the migrated test database.
// Made-up names, addresses and messages only.
const NOW = Math.floor(Date.now() / 1000)
const DAY = 24 * 60 * 60

beforeAll(async () => {
  await addOtherApprover(env.DB)
})

async function helloMessage() {
  const made = await openForm(env.DB, { definition: sayHello, settings: sayHelloSettings })
  const form = (await findForm(env.DB, made.id))!
  const version = (await liveVersion(env.DB, form))!
  const submissionId = crypto.randomUUID()
  const answers: Record<string, string> = {
    call_name: 'Sample Otter',
    respondent: 'sample.otter@example.org',
    message: 'Is there a meet near me?',
  }
  await storeResponse(
    await sealedDb(env.DB),
    form,
    version,
    { submissionId, locale: 'en-GB', answers: answers as never },
    NOW - 3 * DAY,
  )
  const row = await env.DB.prepare(`SELECT id FROM forms_responses WHERE submission_id = ?`)
    .bind(submissionId)
    .first<{ id: string }>()
  return { form, version, id: row!.id }
}

const rows = (responseId: string) =>
  env.DB.prepare(`SELECT * FROM mail_messages WHERE response_id = ? ORDER BY at`)
    .bind(responseId)
    .all<Record<string, unknown>>()
    .then((r) => r.results)

describe('cleanReply', () => {
  it('keeps text with line breaks, trimmed, with Windows line endings made plain', () => {
    expect(cleanReply('  Hello,\r\n\r\nSee you there.\t \n')).toBe('Hello,\n\nSee you there.')
  })

  it('refuses anything that is not printable text of the right length', () => {
    expect(cleanReply('')).toBeNull()
    expect(cleanReply('   \n ')).toBeNull()
    expect(cleanReply(42)).toBeNull()
    expect(cleanReply('a'.repeat(REPLY_MAX + 1))).toBeNull()
    expect(cleanReply('a'.repeat(REPLY_MAX))).not.toBeNull()
    expect(cleanReply('Hello\u0000there')).toBeNull()
    expect(cleanReply('Hello\u001bthere')).toBeNull()
  })
})

describe('helloReplyEmail', () => {
  it('sends our text as written, then the fixed footer, as plain text', () => {
    const mail = helloReplyEmail('Hello,\n\nYes, there is.')
    expect(mail.subject).toBe('A reply to your message to Kinmeet')
    expect(mail.text.startsWith('Hello,\n\nYes, there is.\n\n--\n')).toBe(true)
    expect(mail.text).toContain('just reply to this email')
  })
})

describe('sendHelloReply', () => {
  it('sends to their address, keeps the text sealed, and marks the message replied', async () => {
    const hello = await helloMessage()
    const buffer: MailBindingMessage[] = []
    const sdb = await sealedDb(env.DB)
    const result = await sendHelloReply(
      sdb,
      captureSender('hello', buffer),
      {
        version: hello.version,
        responseId: hello.id,
        actor: EDITOR,
        text: 'Yes, there is one in the park.',
      },
      NOW,
    )
    expect(result).toMatchObject({ result: 'sent' })
    expect(buffer).toHaveLength(1)
    expect(buffer[0]).toMatchObject({ to: 'sample.otter@example.org' })
    expect(buffer[0]!.text).toContain('Yes, there is one in the park.')

    const [stored] = await rows(hello.id)
    expect(stored).toMatchObject({ mailbox: 'hello', direction: 'out', actor: EDITOR, at: NOW })
    expect(String(stored!.body)).not.toContain('park')
    const response = await env.DB.prepare(
      `SELECT replied_at, delete_after FROM forms_responses WHERE id = ?`,
    )
      .bind(hello.id)
      .first<{ replied_at: number; delete_after: number }>()
    expect(response!.replied_at).toBe(NOW)
    expect(stored!.delete_after).toBe(response!.delete_after)
    expect(response!.delete_after).toBe(addMonths(NOW, 12))

    const audit = await env.DB.prepare(
      `SELECT action FROM audit_log WHERE target_id = ? ORDER BY action`,
    )
      .bind(hello.id)
      .all<{ action: string }>()
    expect(audit.results.map((a) => a.action)).toEqual(['mark_replied', 'send_reply'])
    const count = await env.DB.prepare(`SELECT replied_count FROM forms_forms WHERE id = ?`)
      .bind(hello.form.id)
      .first<{ replied_count: number }>()
    expect(count!.replied_count).toBe(1)

    expect(await mailOf(sdb, hello.id, [EDITOR])).toEqual([
      {
        id: stored!.id,
        direction: 'out',
        text: 'Yes, there is one in the park.',
        at: NOW,
        byYou: true,
      },
    ])
    expect((await mailOf(sdb, hello.id, ['mail:usr_testsomeoneelse']))[0]!.byYou).toBe(false)
  })

  it('moves every earlier reply on with the latest one, so the conversation is kept together', async () => {
    const hello = await helloMessage()
    const sdb = await sealedDb(env.DB)
    const input = { version: hello.version, responseId: hello.id, actor: EDITOR }
    await sendHelloReply(sdb, captureSender('hello'), { ...input, text: 'First.' }, NOW - DAY)
    await sendHelloReply(sdb, captureSender('hello'), { ...input, text: 'Second.' }, NOW)
    const stored = await rows(hello.id)
    expect(stored.map((m) => m.delete_after)).toEqual([addMonths(NOW, 12), addMonths(NOW, 12)])
    // A reply marked by hand moves them on too.
    expect(await recordEvent(env.DB, hello.version, hello.id, 'replied', EDITOR, NOW + DAY)).toBe(
      'recorded',
    )
    expect((await rows(hello.id)).map((m) => m.delete_after)).toEqual([
      addMonths(NOW + DAY, 12),
      addMonths(NOW + DAY, 12),
    ])
  })

  it('stores nothing and marks nothing when the send fails', async () => {
    const hello = await helloMessage()
    const failing: MailboxSender = {
      mode: 'live',
      send: vi
        .fn()
        .mockRejectedValue(Object.assign(new Error('nope'), { code: 'E_SENDER_NOT_VERIFIED' })),
    }
    const result = await sendHelloReply(
      await sealedDb(env.DB),
      failing,
      { version: hello.version, responseId: hello.id, actor: EDITOR, text: 'Hello.' },
      NOW,
    )
    expect(result).toEqual({ result: 'send_failed', code: 'E_SENDER_NOT_VERIFIED' })
    expect(await rows(hello.id)).toEqual([])
    const response = await env.DB.prepare(`SELECT replied_at FROM forms_responses WHERE id = ?`)
      .bind(hello.id)
      .first<{ replied_at: number | null }>()
    expect(response!.replied_at).toBeNull()
  })

  it('sends nothing when they left no address', async () => {
    const hello = await helloMessage()
    // Made up: a message stored without an address (a form whose address question is optional).
    await env.DB.prepare(
      `UPDATE forms_responses SET address = NULL, address_ciphertext = NULL, address_index = NULL WHERE id = ?`,
    )
      .bind(hello.id)
      .run()
    const sender: MailboxSender = { mode: 'live', send: vi.fn() }
    const result = await sendHelloReply(
      await sealedDb(env.DB),
      sender,
      { version: hello.version, responseId: hello.id, actor: EDITOR, text: 'Hello.' },
      NOW,
    )
    expect(result).toEqual({ result: 'no_address' })
    expect(sender.send).not.toHaveBeenCalled()
  })
})

describe('keeping and deleting replies', () => {
  it('deletes the replies with their message, by hand or by the daily job', async () => {
    const byHand = await helloMessage()
    const byJob = await helloMessage()
    const sdb = await sealedDb(env.DB)
    for (const hello of [byHand, byJob])
      await sendHelloReply(
        sdb,
        captureSender('hello'),
        { version: hello.version, responseId: hello.id, actor: EDITOR, text: 'Hello.' },
        NOW,
      )
    await deleteResponse(env.DB, byHand.form.id, byHand.id, EDITOR)
    expect(await rows(byHand.id)).toEqual([])

    const counts = await deleteExpiredRows(env.DB, addMonths(NOW, 12) + 1)
    expect(counts.mail_messages).toBeGreaterThanOrEqual(1)
    expect(await rows(byJob.id)).toEqual([])
  })

  it('goes with its response if the row is deleted some other way, by the cascade', async () => {
    const hello = await helloMessage()
    await sendHelloReply(
      await sealedDb(env.DB),
      captureSender('hello'),
      { version: hello.version, responseId: hello.id, actor: EDITOR, text: 'Hello.' },
      NOW,
    )
    await env.DB.batch([
      env.DB.prepare('DELETE FROM forms_answers WHERE response_id = ?').bind(hello.id),
      env.DB.prepare('DELETE FROM forms_moves WHERE response_id = ?').bind(hello.id),
      env.DB.prepare('DELETE FROM forms_responses WHERE id = ?').bind(hello.id),
    ])
    expect(await rows(hello.id)).toEqual([])
  })

  it('goes across to the safeguarding lead in a hand-over, which succeeds and deletes it here', async () => {
    const hello = await helloMessage()
    const sdb = await sealedDb(env.DB)
    await sendHelloReply(
      sdb,
      captureSender('hello'),
      {
        version: hello.version,
        responseId: hello.id,
        actor: EDITOR,
        text: 'Thanks for writing. Sample reply.',
      },
      NOW,
    )
    const detail = (await readResponse(sdb, hello.form.id, hello.id, EDITOR, NOW))!
    const content = handoverContent(
      hello.form,
      hello.version,
      detail,
      [],
      await mailOf(sdb, hello.id, []),
    )
    expect(JSON.parse(content).mail).toEqual([
      { direction: 'out', at: NOW, text: 'Thanks for writing. Sample reply.' },
    ])
    const store = (await storeFromEnv({ DB: env.DB, SAFEGUARDING_KEY: makeTestKey() }))!
    const result = await handOverResponse(
      env.DB,
      store,
      { id: hello.id, content, receivedAt: detail.receivedAt },
      { id: EDITOR, name: 'Test Editor' },
      NOW,
    )
    expect(result).toBe('handed_over')
    expect(await rows(hello.id)).toEqual([])
    const copy = await store.readBack((await store.idsFor(`forms_responses:${hello.id}`))[0]!)
    expect(copy!.content).toBe(content)
  })

  it('never shows, keeps or hands over a reply whose send did not finish', async () => {
    const hello = await helloMessage()
    const sdb = await sealedDb(env.DB)
    // A send that never comes back, as when the tab is closed and the request cancelled.
    const stuck: MailboxSender = { mode: 'live', send: () => new Promise(() => {}) }
    void sendHelloReply(
      sdb,
      stuck,
      { version: hello.version, responseId: hello.id, actor: EDITOR, text: 'Never sent.' },
      NOW,
    )
    await vi.waitFor(async () => expect(await rows(hello.id)).toHaveLength(1))
    const [claimed] = await rows(hello.id)
    expect(claimed).toMatchObject({ sent_at: null, delete_after: NOW + CLAIM_SECONDS })
    // Not in the conversation, and so not in a hand-over either.
    expect(await mailOf(sdb, hello.id, [EDITOR])).toEqual([])
    // A reply that does finish moves only itself on, not the stuck one.
    await sendHelloReply(
      sdb,
      captureSender('hello'),
      { version: hello.version, responseId: hello.id, actor: EDITOR, text: 'Sent.' },
      NOW + 60,
    )
    expect((await mailOf(sdb, hello.id, [EDITOR])).map((m) => m.text)).toEqual(['Sent.'])
    // The daily job deletes the stuck claim once its few minutes are up.
    await deleteExpiredRows(env.DB, NOW + CLAIM_SECONDS)
    expect((await rows(hello.id)).map((r) => r.sent_at)).toEqual([NOW + 60])
  })

  it('deletes a message past its own date even if its response were kept', async () => {
    const hello = await helloMessage()
    await sendHelloReply(
      await sealedDb(env.DB),
      captureSender('hello'),
      { version: hello.version, responseId: hello.id, actor: EDITOR, text: 'Hello.' },
      NOW,
    )
    // Made-up drift: the response is kept longer than its message (it can't happen in the code).
    await env.DB.prepare(`UPDATE forms_responses SET delete_after = ? WHERE id = ?`)
      .bind(addMonths(NOW, 24), hello.id)
      .run()
    await env.DB.prepare(`UPDATE mail_messages SET delete_after = ? WHERE response_id = ?`)
      .bind(NOW + DAY, hello.id)
      .run()
    await deleteExpiredRows(env.DB, NOW + 2 * DAY)
    expect(await rows(hello.id)).toEqual([])
  })

  it('re-seals replies with the current key in the daily job, and they still open', async () => {
    const hello = await helloMessage()
    const sdb = await sealedDb(env.DB)
    await sendHelloReply(
      sdb,
      captureSender('hello'),
      { version: hello.version, responseId: hello.id, actor: EDITOR, text: 'Kept safe.' },
      NOW,
    )
    const counts = await resealForms(sdb)
    expect(counts.failed).toBe(0)
    expect((await mailOf(sdb, hello.id, []))[0]!.text).toBe('Kept safe.')
  })
})
