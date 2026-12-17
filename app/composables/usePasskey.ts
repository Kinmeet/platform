// Passkey ceremonies in the browser (#232, ADR-0016). Each one asks our own
// server to start, lets the browser's passkey manager answer with
// `@simplewebauthn/browser` (bundled from our own origin, never a CDN), and
// sends the answer back to finish. Nothing about the person is kept here.
//
// Every failure comes back as a code that the page words from the locale
// file: the server's own code (`expired`, `link_expired`, …) or one of the
// browser's below.
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser'
import { refusalOf } from './useFormDraft'

/**
 * Codes for what went wrong in the browser rather than on the server. When
 * signing in or confirming, the browser gives the same `NotAllowedError`
 * whether the person cancelled or the device has no passkey for Kinmeet, so
 * that is `no_passkey`, worded to cover both. When setting one up, it can
 * only be `cancelled` (or a timeout).
 */
export type BrowserPasskeyCode =
  'not_supported' | 'cancelled' | 'no_passkey' | 'already_on_device' | 'failed'

/** Codes that ask the person to try again, rather than say something is wrong. */
export const TRY_AGAIN_CODES: ReadonlySet<string> = new Set(['cancelled', 'no_passkey'])

export class PasskeyFailure extends Error {
  constructor(
    readonly code: string,
    readonly confirm: string | null = null,
    /** Where to add an account, for someone allowed to, when theirs isn't here yet. */
    readonly addPeople: string | null = null,
  ) {
    super(code)
  }
}

function failureOf(error: unknown, ceremony: 'assertion' | 'enrolment'): PasskeyFailure {
  if (error instanceof PasskeyFailure) return error
  const server = refusalOf(error)
  if (server) {
    const data = (error as { data?: { confirm?: unknown; add_people?: unknown } }).data
    return new PasskeyFailure(
      server,
      typeof data?.confirm === 'string' ? data.confirm : null,
      typeof data?.add_people === 'string' ? data.add_people : null,
    )
  }
  const name = (error as { name?: unknown })?.name
  const code = (error as { code?: unknown })?.code
  if (code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED') {
    return new PasskeyFailure('already_on_device')
  }
  if (name === 'NotAllowedError' && ceremony === 'assertion') {
    return new PasskeyFailure('no_passkey')
  }
  if (name === 'NotAllowedError' || name === 'AbortError' || code === 'ERROR_CEREMONY_ABORTED') {
    return new PasskeyFailure('cancelled')
  }
  return new PasskeyFailure('failed')
}

async function browserLibrary() {
  const library = await import('@simplewebauthn/browser')
  if (!library.browserSupportsWebAuthn()) throw new PasskeyFailure('not_supported')
  return library
}

/**
 * Where focus goes when a ceremony ends, the first that is on the page: the
 * next step, else the button pressed (enabled again), else the message. The
 * button is disabled while it loads and may be swapped out after, so focus
 * would otherwise fall to the page (WCAG 2.4.3, the Accessibility Reviewer,
 * #232). Each passkey page uses these ids.
 */
export const AFTER_CEREMONY = ['passkey-next', 'passkey-button', 'passkey-announcement'] as const

const post = <T>(path: string, body: Record<string, unknown>) =>
  $fetch<T>(path, { method: 'POST', body })

/** Signs in, or re-checks, with a passkey the browser offers. */
export async function passkeyAssertion(
  base: '/api/auth/passkey/sign-in' | '/api/auth/passkey/step-up',
  next: string,
): Promise<{ next: string; notice?: string | null }> {
  try {
    const { startAuthentication } = await browserLibrary()
    const { options } = await post<{ options: PublicKeyCredentialRequestOptionsJSON }>(
      `${base}/start`,
      {},
    )
    const response = await startAuthentication({ optionsJSON: options })
    return await post(`${base}/finish`, { response, next })
  } catch (error) {
    throw failureOf(error, 'assertion')
  }
}

/**
 * Enrols a new passkey, from an enrolment link or from a Kinmeet mail session.
 * `onStarted` sees the start's answer (such as an enrolment link's `kind`)
 * while the browser asks the person, so the page can say what will happen.
 */
export async function passkeyEnrolment<T>(
  base: '/api/auth/passkey/enrol' | '/api/auth/passkey/switch-over',
  extra: Record<string, unknown> = {},
  onStarted: (started: { kind?: unknown }) => void = () => {},
): Promise<T> {
  try {
    const { startRegistration } = await browserLibrary()
    const { options, ...started } = await post<{
      options: PublicKeyCredentialCreationOptionsJSON
      kind?: unknown
    }>(`${base}/start`, extra)
    onStarted(started)
    const response = await startRegistration({ optionsJSON: options })
    return await post<T>(`${base}/finish`, { ...extra, response })
  } catch (error) {
    throw failureOf(error, 'enrolment')
  }
}
