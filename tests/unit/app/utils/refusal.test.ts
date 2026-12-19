import { describe, expect, it } from 'vitest'
import messages from '../../../../i18n/locales/en-GB.json'
import {
  canTryAgain,
  isSignedOut,
  refusalMessage,
  signInAgainLink,
} from '../../../../app/utils/refusal'

// The shared lookup for admin refusal codes (APP-03, #207), against the real messages, so a
// missing key shows up here and not as a raw key on an admin screen.
type Tree = { [key: string]: string | Tree }
function lookup(key: string): string | undefined {
  let node: string | Tree | undefined = messages as Tree
  for (const part of key.split('.')) {
    if (typeof node !== 'object') return undefined
    node = node[part]
  }
  return typeof node === 'string' ? node : undefined
}
const i18n = {
  te: (key: string) => lookup(key) !== undefined,
  t: (key: string) => lookup(key) ?? key,
}

describe('refusalMessage', () => {
  it('says the sign-in has ended for signed_out', () => {
    expect(refusalMessage('signed_out', i18n)).toBe(
      'Your sign-in has ended. Sign in again to carry on.',
    )
  })

  it('has words for sign_in_unavailable', () => {
    expect(refusalMessage('sign_in_unavailable', i18n)).toBe(
      "Signing in isn't working at the moment. Try again in a few minutes.",
    )
  })

  it('falls back to the generic failure for a code with no words, or no code', () => {
    const failed = "That didn't work. Check your connection and try again."
    expect(refusalMessage('made_up_code', i18n)).toBe(failed)
    expect(refusalMessage(null, i18n)).toBe(failed)
    expect(refusalMessage(undefined, i18n)).toBe(failed)
  })

  it('looks in each scope in turn, then the builder words', () => {
    const scopes = ['forms.responses.refusals', 'forms.builder.refusals']
    // In both scopes: the first wins.
    expect(refusalMessage('changed', i18n, scopes)).toBe('Someone else moved this answer first.')
    // Only in the second.
    expect(refusalMessage('signed_out', i18n, scopes)).toBe(
      'Your sign-in has ended. Sign in again to carry on.',
    )
  })
})

describe('isSignedOut', () => {
  it('is true only for signed_out', () => {
    expect(isSignedOut('signed_out')).toBe(true)
    expect(isSignedOut('forbidden')).toBe(false)
    expect(isSignedOut('sign_in_unavailable')).toBe(false)
    expect(isSignedOut(null)).toBe(false)
  })
})

describe('signInAgainLink', () => {
  it('signs in and comes back to the page', () => {
    // A plain path: the server's safeNext refuses a query, so pages pass route.path.
    expect(signInAgainLink('/admin/forms/sample-id')).toBe(
      '/api/auth/sign-in?next=%2Fadmin%2Fforms%2Fsample-id',
    )
  })
})

// Whether a page that didn't load offers Try again (D6): only where asking again could help.
describe('canTryAgain', () => {
  it('offers it for a failure that may pass, or none at all', () => {
    for (const code of ['failed', 'sign_in_unavailable', 'changed', null, undefined]) {
      expect(canTryAgain(code), String(code)).toBe(true)
    }
  })

  it('never offers it where each refusal has its own way on', () => {
    for (const code of ['signed_out', 'forbidden', 'not_found', 'step_up_required']) {
      expect(canTryAgain(code), code).toBe(false)
    }
  })
})
