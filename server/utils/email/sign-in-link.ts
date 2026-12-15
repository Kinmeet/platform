/**
 * Sending an own-email helper their sign-in link (#232, ADR-0016 "Sending
 * the link", under ADR-0006's rules for fixed templates).
 *
 * - **One fixed template.** The message is built here from `email.signInLink`
 *   in `i18n/locales/`, with the link as the only thing that changes. It
 *   opens with "Hello," and never repeats anything a visitor typed, so the
 *   request form can't be used to send someone words of an attacker's
 *   choosing. Plain text only: nothing in it reports back when it is opened.
 * - **One sender address.** The Cloudflare Email Service `send_email`
 *   binding `SIGN_IN_EMAIL` is restricted in `wrangler.jsonc` to the address
 *   in `SIGN_IN_EMAIL_FROM`, so nothing else can be sent from it.
 * - **Fails closed.** Without the binding or the address, `signInMailer`
 *   returns null and the route answers 503 for every address alike. Errors
 *   are logged as a code only, never the address or the link.
 * - **Behind an interface.** `SignInMailer` takes the binding's shape, so
 *   tests pass a fake binding and read what it was given.
 */
import messages from '../../../i18n/locales/en-GB.json'

/** What a Cloudflare `send_email` binding takes (Email Sending Workers API). */
export interface OutgoingEmail {
  from: string
  to: string
  subject: string
  text: string
}

/** The `send_email` binding, or a fake with the same `send`. */
export interface SendEmailBinding {
  send(message: OutgoingEmail): Promise<unknown>
}

export interface SignInMailerEnv {
  SIGN_IN_EMAIL?: SendEmailBinding
  SIGN_IN_EMAIL_FROM?: string
}

/** The landing page; the token goes after `#`, so it never reaches a request log. */
export const EMAIL_LINK_PAGE = '/sign-in-link'

const FROM = /^[a-z0-9.-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/

export interface SignInMailer {
  /** Sends the fixed message to `to`. Throws the binding's error on failure. */
  send(input: { to: string; origin: string; token: string }): Promise<void>
}

/** The fixed sign-in message for this link. */
export function signInLinkMessage(link: string): { subject: string; text: string } {
  const copy = messages.email.signInLink
  return {
    subject: copy.subject,
    text: [copy.greeting, copy.intro, link, copy.expiry, copy.ignore, copy.noReply].join('\n\n'),
  }
}

/** The mailer for this environment, or null when sending is not set up. */
export function signInMailer(env: SignInMailerEnv): SignInMailer | null {
  const binding = env.SIGN_IN_EMAIL
  const from = env.SIGN_IN_EMAIL_FROM ?? ''
  if (!binding || typeof binding.send !== 'function' || !FROM.test(from)) return null
  return {
    async send({ to, origin, token }) {
      // A backstop as in ADR-0006: no header can be smuggled in with the address.
      if (/\p{Cc}/u.test(to) || to.split('@').length !== 2) throw new Error('email_invalid_address')
      const message = signInLinkMessage(`${origin}${EMAIL_LINK_PAGE}#${token}`)
      await binding.send({ from, to, ...message })
    },
  }
}

/** A code for the log from a send that failed: the binding's own code, never its message. */
export function sendFailureCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && /^E_[A-Z_]{1,40}$/.test(code) ? code : 'unknown'
}
