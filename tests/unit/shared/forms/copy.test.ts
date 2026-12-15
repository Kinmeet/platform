import { describe, expect, it } from 'vitest'
import { copyProblems, hasSensitiveTerm, normaliseForChecks } from '../../../../shared/forms/copy'

// The checks on the words admins write for a stored form (ADR-0011): banned terms, US spellings,
// labels asking for credentials, and the terms that need a second approver. Moved here, with
// their cases, from the ADR-0010 publish checks (#158, #160, #163). Made-up text only.

describe('copy problems', () => {
  it('passes plain British English', () => {
    expect(copyProblems('Tell us what you would like to organise at a sample meet.')).toEqual([])
  })

  it.each([
    ['a banned term', 'Join our local chapter', 'banned_term'],
    ['a banned term split by a zero-width space', 'Join our local chap​ter', 'banned_term'],
    ['a US spelling', 'Our favorite color', 'us_spelling'],
    ['a password', 'Enter your password', 'asks_for_credentials'],
    ['bank details', 'Your sort code and account number', 'asks_for_credentials'],
    ['a code', 'Type the verification code we sent', 'asks_for_credentials'],
    // Nadia, #158: wider credential words, and text that hides a word.
    ['sign-in details', 'Your sign-in details', 'asks_for_credentials'],
    ['a credit card', 'Your credit card', 'asks_for_credentials'],
    ['a bank account', 'Your bank account', 'asks_for_credentials'],
    ['an IBAN', 'Your IBAN', 'asks_for_credentials'],
    ['security questions', 'Answers to your security questions', 'asks_for_credentials'],
    ['a credential word in full-width letters', 'Your ｐａｓｓｗｏｒｄ', 'asks_for_credentials'],
  ])('finds %s', (_name, words, code) => {
    expect(copyProblems(words)).toContain(code)
  })

  it('reads text as the checks do, without changing what is stored', () => {
    const written = 'ｃｈａｐ​ter'
    expect(normaliseForChecks(written)).toBe('chapter')
    expect(written).toBe('ｃｈａｐ​ter')
  })
})

describe('sensitive terms', () => {
  const inEnglish = (words: string) => hasSensitiveTerm(words)

  it.each([
    'Tell us about your health',
    'Any criminal record',
    'A DBS check',
    'Your religion',
    'Your bank',
    'Any ｃｏｎｖｉｃｔｉｏｎｓ',
    // Widened on #163 (Ezra): UK GDPR Articles 9 and 10, and what we never store.
    'Your race',
    'Racial background',
    'Political views',
    'Your beliefs',
    'Your faith',
    'Trade union membership',
    'Genetic details',
    'Biometric details',
    'Your sex life',
    'Your gender',
    'Are you trans?',
    'Are you pregnant?',
    'Mental wellbeing',
    'Any offences',
    'Any cautions',
    'Ever arrested?',
    'Police contact',
    'Your date of birth',
    'Your home address',
    'Your postcode',
    'Your sort\ncode',
    'Your card  number',
    'Your PIN',
  ])('finds "%s"', (words) => {
    expect(inEnglish(words)).toBe(true)
  })

  it.each(['Transport to a sample meet', 'A spinning top', 'A made-up embrace'])(
    'passes a word that only contains a term: "%s"',
    (words) => {
      expect(inEnglish(words)).toBe(false)
    },
  )

  it('reads text as the other checks do, so spacing and look-alike letters cannot hide a term', () => {
    expect(hasSensitiveTerm('Your   \uff48\uff45\uff41\uff4c\uff54\uff48')).toBe(true)
  })
})
