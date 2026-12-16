import { describe, expect, it, vi } from 'vitest'
import {
  captureSender,
  checkRecipient,
  mailboxSender,
  type MailBindingMessage,
} from '../../../../server/mail/outbound'

// Sending from a shared address (ADR-0021, #396). Made-up addresses only.
const MAIL = { to: 'sample.otter@example.org', subject: 'A subject', text: 'Some text.' }

describe('mailboxSender', () => {
  it('captures, and never sends, in local runs, tests, Previews and staging', async () => {
    const binding = { send: vi.fn() }
    for (const KINMEET_ENV of ['local', 'test', 'preview', 'staging']) {
      const sender = mailboxSender(
        { KINMEET_ENV, MAIL: binding, HELLO_EMAIL_FROM: 'hello@example.org' },
        'hello',
      )
      expect(sender?.mode).toBe('capture')
      await sender!.send(MAIL)
    }
    expect(binding.send).not.toHaveBeenCalled()
  })

  it('sends on live from the shared address, with replies coming back to it', async () => {
    const binding = { send: vi.fn().mockResolvedValue({ messageId: 'cf-sample-id' }) }
    const sender = mailboxSender(
      { KINMEET_ENV: 'live', MAIL: binding, HELLO_EMAIL_FROM: 'hello@example.org' },
      'hello',
    )
    expect(sender?.mode).toBe('live')
    expect(await sender!.send(MAIL)).toEqual({ providerId: 'cf-sample-id' })
    expect(binding.send).toHaveBeenCalledWith({
      from: { email: 'hello@example.org', name: 'Kinmeet' },
      replyTo: 'hello@example.org',
      ...MAIL,
    })
  })

  it('fails closed without the binding, without the address, or with another address', () => {
    const binding = { send: vi.fn() }
    const from = 'hello@example.org'
    expect(mailboxSender({ KINMEET_ENV: 'live', HELLO_EMAIL_FROM: from }, 'hello')).toBeNull()
    expect(mailboxSender({ KINMEET_ENV: 'live', MAIL: binding }, 'hello')).toBeNull()
    expect(
      mailboxSender(
        { KINMEET_ENV: 'live', MAIL: binding, HELLO_EMAIL_FROM: 'no-reply@example.org' },
        'hello',
      ),
    ).toBeNull()
    // A missing or misspelt environment is treated as live, never as a test site.
    expect(mailboxSender({ MAIL: binding }, 'hello')).toBeNull()
    expect(mailboxSender({ KINMEET_ENV: 'stagng', HELLO_EMAIL_FROM: from }, 'hello')).toBeNull()
    expect(mailboxSender(undefined, 'hello')).toBeNull()
  })

  it('keeps no provider id it can not use', async () => {
    const binding = { send: vi.fn().mockResolvedValue(undefined) }
    const sender = mailboxSender(
      { KINMEET_ENV: 'live', MAIL: binding, HELLO_EMAIL_FROM: 'hello@example.org' },
      'hello',
    )
    expect(await sender!.send(MAIL)).toEqual({ providerId: null })
  })
})

describe('the address backstop', () => {
  it('refuses an address that could add a header', async () => {
    expect(() => checkRecipient('sample@example.org\r\nBcc: other@example.org')).toThrow()
    expect(() => checkRecipient('a@b@example.org')).toThrow()
    for (const list of [
      'sample@example.org, other@example.org',
      'sample@example.org;other@example.org',
      '"Sample" <sample@example.org>',
      'sample @example.org',
    ])
      expect(() => checkRecipient(list)).toThrow()
    expect(() => checkRecipient('sample@example.org')).not.toThrow()
    const binding = { send: vi.fn() }
    const sender = mailboxSender(
      { KINMEET_ENV: 'live', MAIL: binding, HELLO_EMAIL_FROM: 'hello@example.org' },
      'hello',
    )
    await expect(
      sender!.send({ ...MAIL, to: 'x@example.org\nBcc: y@example.org' }),
    ).rejects.toThrow()
    expect(binding.send).not.toHaveBeenCalled()
  })

  it('captures into a test buffer and logs a code only', async () => {
    const buffer: MailBindingMessage[] = []
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await captureSender('hello', buffer).send(MAIL)
    expect(buffer).toEqual([
      expect.objectContaining({ to: MAIL.to, subject: MAIL.subject, text: MAIL.text }),
    ])
    expect(log.mock.calls.flat().join(' ')).not.toContain('example.org')
    log.mockRestore()
  })
})
