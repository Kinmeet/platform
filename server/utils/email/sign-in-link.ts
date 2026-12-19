/**
 * Sending an own-email helper their sign-in link (#232, ADR-0016 "Sending
 * the link", under ADR-0006's rules for fixed templates).
 *
 * - **One fixed template.** The message is built here from `email.signInLink`
 *   in `i18n/locales/`, with the link as the only thing that changes. It
 *   opens with "Hello," and never repeats anything a visitor typed, so the
 *   request form can't be used to send someone words of an attacker's
 *   choosing. Plain text only: nothing in it reports back when it is opened.
 * - **Live sends; nowhere else does.** Live has a Cloudflare Email Service
 *   `send_email` binding, `SIGN_IN_EMAIL`, restricted in `wrangler.jsonc` to
 *   the one address in `SIGN_IN_EMAIL_FROM`. Local runs, tests, Previews and
 *   staging use the capture transport (ADR-0006, ADR-0016 "Sending the
 *   link"): it keeps nothing and logs the template id only, so nothing is
 *   sent from the live domain to made-up addresses.
 * - **Fails closed.** On live, or wherever `KINMEET_ENV` is missing or
 *   misspelt, a missing binding or address makes `signInMailer` return null,
 *   and the route answers 503 for every address alike. Errors are logged as
 *   a code only, never the address or the link.
 * - **Behind an interface.** `SignInMailer` takes the binding's shape, so
 *   tests pass a fake binding and read what it was given, or a capture
 *   mailer with a buffer of their own.
 */
import messages from '../../../i18n/locales/en-GB.json'
import { EMAIL_LINK_MINUTES } from '../../../shared/identity/email-links'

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
  KINMEET_ENV?: string
}

/** Where the capture transport is used instead of sending (ADR-0006). */
export const CAPTURE_ENVIRONMENTS: ReadonlySet<string> = new Set([
  'local',
  'test',
  'preview',
  'staging',
])

/** The template id, the only thing the capture transport logs. */
export const SIGN_IN_LINK_TEMPLATE = 'sign_in_link'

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
    text: [
      copy.greeting,
      copy.intro,
      link,
      // How long it works comes from the setting itself, never written into the copy.
      copy.expiry.replace('{minutes}', String(EMAIL_LINK_MINUTES)),
      copy.ignore,
      copy.noReply,
    ].join('\n\n'),
  }
}

/** Refuses an address that could add a header (ADR-0006's backstop). */
function checkAddress(to: string) {
  if (/\p{Cc}/u.test(to) || to.split('@').length !== 2) throw new Error('email_invalid_address')
}

/**
 * The capture transport: builds the message as it would be sent, then keeps
 * it only in `buffer` when a test passes one, and logs the template id only.
 */
export function captureMailer(buffer?: OutgoingEmail[]): SignInMailer {
  return {
    async send({ to, origin, token }) {
      checkAddress(to)
      const message = signInLinkMessage(`${origin}${EMAIL_LINK_PAGE}#${token}`)
      if (buffer) buffer.push({ from: 'capture@example.invalid', to, ...message })
      console.log(JSON.stringify({ code: 'email_captured', template: SIGN_IN_LINK_TEMPLATE }))
    },
  }
}

/** The mailer for this environment, or null when live sending is not set up. */
export function signInMailer(env: SignInMailerEnv): SignInMailer | null {
  if (env.KINMEET_ENV && CAPTURE_ENVIRONMENTS.has(env.KINMEET_ENV)) return captureMailer()
  const binding = env.SIGN_IN_EMAIL
  const from = env.SIGN_IN_EMAIL_FROM ?? ''
  if (!binding || typeof binding.send !== 'function' || !FROM.test(from)) return null
  return {
    async send({ to, origin, token }) {
      checkAddress(to)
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
