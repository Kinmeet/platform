/**
 * Sending mail from a shared Kinmeet address (ADR-0022, #396), the first part of plan 08 chunk 3.
 * Today one address sends: hello@, for replies to say hello messages. Another is added by naming
 * it in `MAILBOXES`, in the `send_email` binding's allowed senders and in its `*_EMAIL_FROM`
 * variable, and nothing here changes.
 *
 * - **Live sends; nowhere else does.** Live has the Cloudflare Email Service binding `MAIL`,
 *   restricted in `wrangler.jsonc` to the addresses in `MAILBOXES`. Local runs, tests, Previews and
 *   staging use the capture transport, as sign-in links do (ADR-0006, ADR-0016): it keeps nothing
 *   and logs a code only, so made-up addresses never get mail from the live domain.
 * - **Fails closed.** On live, or wherever `KINMEET_ENV` is missing or misspelt, a missing binding
 *   or address makes `mailboxSender` return null and the route answers 503.
 * - **Plain text only**, with no tracking of any kind. Nothing reports back when it is opened.
 * - **Logs codes only**: never an address, a subject or a body.
 */
import { CAPTURE_ENVIRONMENTS, sendFailureCode } from '../utils/email/sign-in-link'

/** The shared addresses the platform sends from, by key, with the variable that holds each. */
export const MAILBOXES = {
  hello: { fromVar: 'HELLO_EMAIL_FROM' },
} as const
export type MailboxKey = keyof typeof MAILBOXES

/** What the Email Service binding takes (the structured form). */
export interface MailBindingMessage {
  from: { email: string; name: string }
  to: string
  replyTo: string
  subject: string
  text: string
}

/** The `send_email` binding, or a fake with the same `send`. */
export interface MailBinding {
  send(message: MailBindingMessage): Promise<unknown>
}

export interface OutboundMail {
  to: string
  subject: string
  text: string
}

export interface MailboxSender {
  /** `capture` where nothing is really sent: the page says so. */
  mode: 'live' | 'capture'
  /** Sends one message. Throws on failure, with the binding's error code where it has one. */
  send(mail: OutboundMail): Promise<{ providerId: string | null }>
}

const ADDRESS = /^[a-z0-9.-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/
const FROM_NAME = 'Kinmeet'

/** Refuses an address that could add a header (ADR-0006's backstop). */
export function checkRecipient(to: string): void {
  // One address only: no control characters, no second @, nothing that makes a list or a
  // display name (Nadia, #411).
  if (/[\p{Cc}<>",;\s]/u.test(to) || to.split('@').length !== 2 || to.length > 254)
    throw Object.assign(new Error('email_invalid_address'), { code: 'E_INVALID_ADDRESS' })
}

/** The provider's id for a send, when it gives a usable one. */
function providerIdOf(result: unknown): string | null {
  const id = (result as { messageId?: unknown } | null)?.messageId
  return typeof id === 'string' && id.length >= 1 && id.length <= 255 ? id : null
}

/**
 * The capture transport: builds the message as it would be sent, keeps it only in `buffer` when a
 * test passes one, and logs a code only.
 */
export function captureSender(mailbox: MailboxKey, buffer?: MailBindingMessage[]): MailboxSender {
  return {
    mode: 'capture',
    async send(mail) {
      checkRecipient(mail.to)
      const from = `${mailbox}@example.invalid`
      if (buffer) buffer.push({ from: { email: from, name: FROM_NAME }, replyTo: from, ...mail })
      console.log(JSON.stringify({ code: 'mail_captured', mailbox }))
      return { providerId: null }
    },
  }
}

export interface MailEnv {
  MAIL?: MailBinding
  KINMEET_ENV?: string
  [variable: string]: unknown
}

/** The sender for a shared address in this environment, or null when sending is not set up. */
export function mailboxSender(env: MailEnv | undefined, mailbox: MailboxKey): MailboxSender | null {
  if (!env) return null
  if (typeof env.KINMEET_ENV === 'string' && CAPTURE_ENVIRONMENTS.has(env.KINMEET_ENV))
    return captureSender(mailbox)
  const binding = env.MAIL
  const from = env[MAILBOXES[mailbox].fromVar]
  if (!binding || typeof binding.send !== 'function') return null
  if (typeof from !== 'string' || !ADDRESS.test(from) || !from.startsWith(`${mailbox}@`))
    return null
  return {
    mode: 'live',
    async send(mail) {
      checkRecipient(mail.to)
      // Replies come back to the same shared address, so they reach whoever answers it.
      const result = await binding.send({
        from: { email: from, name: FROM_NAME },
        replyTo: from,
        ...mail,
      })
      return { providerId: providerIdOf(result) }
    },
  }
}

export { sendFailureCode }

/** The sender for a shared address, from a request's bindings. */
export function mailboxSenderOf(
  event: { context: unknown },
  mailbox: MailboxKey,
): MailboxSender | null {
  const env = (event.context as { cloudflare?: { env?: MailEnv } }).cloudflare?.env
  return mailboxSender(env, mailbox)
}
