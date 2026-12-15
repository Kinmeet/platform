import { bannedTerms } from '../copy/banned-terms'

/**
 * The checks run over the words admins write for a stored form (ADR-0011, and the rule on stored
 * admin text in .claude/rules/terminology-and-copy.md): the same banned terms as `check:copy`,
 * US spellings, labels that ask for credentials, and the terms that make a change need a second
 * approver. Used by the purpose policy (./policy.ts) on save and on publish.
 */

/** Labels must never ask for these, so nobody can use our name to collect them (Nadia). */
const CREDENTIALS =
  /\b(?:pass(?:word|code|phrase)s?|pins?|pin (?:number|code)s?|bank (?:details|accounts?)|(?:credit|debit) cards?|card (?:number|details)s?|sort codes?|account numbers?|iban|security (?:codes?|questions?)|cvv|one[- ]time (?:code|password)s?|verification codes?|(?:log|sign)[- ]?in details)\b/i

/**
 * Text as the copy checks read it: compatibility forms folded (NFKC, so
 * full-width or styled letters match) and invisible format characters
 * removed (`\p{Cf}`, such as zero-width spaces), so neither can slip a
 * banned word past them (Nadia, #158). The stored text is left as written.
 */
export function normaliseForChecks(value: string): string {
  return value.normalize('NFKC').replace(/\p{Cf}/gu, '')
}

/** Common US spellings, with the British one to use. `check:copy` uses them too. */
export const US_SPELLINGS: readonly { pattern: RegExp; use: string }[] = [
  { pattern: /\bcolor(?:s|ed|ful)?\b/i, use: 'colour' },
  { pattern: /\bfavor(?:s|ed|ite|ites)?\b/i, use: 'favour' },
  { pattern: /\bbehavior(?:s|al)?\b/i, use: 'behaviour' },
  { pattern: /\bhonor(?:s|ed)?\b/i, use: 'honour' },
  { pattern: /\bcenter(?:s|ed)?\b/i, use: 'centre' },
  { pattern: /\b(?:organiz|recogniz|apologiz|realiz|analyz|prioritiz)\w*/i, use: '-ise' },
  { pattern: /\b(?:traveled|traveling|canceled|canceling)\b/i, use: 'travelled, cancelled' },
  { pattern: /\bdefense\b/i, use: 'defence' },
]

/** Copy problems in one piece of admin text, as codes. */
export function copyProblems(written: string): string[] {
  const value = normaliseForChecks(written)
  const codes: string[] = []
  if (bannedTerms.some(({ pattern }) => pattern.test(value))) codes.push('banned_term')
  if (US_SPELLINGS.some(({ pattern }) => pattern.test(value))) codes.push('us_spelling')
  if (CREDENTIALS.test(value)) codes.push('asks_for_credentials')
  return codes
}

/**
 * Words that suggest special-category, criminal-record or credential data.
 * Any of them in any text, in any locale, wording-only changes included,
 * means a person must look before the version publishes (Ezra, #160 and
 * #163). A false positive only costs a second look; a miss costs a quiet
 * new kind of data.
 */
const SENSITIVE_TERMS = new RegExp(
  `\\b(?:${[
    // Health, disability and sex life (UK GDPR Article 9)
    'health',
    'medical',
    'medic(?:ine|ines|ation)',
    'diagnos(?:is|es|ed)',
    'disab(?:ility|ilities|led)',
    'mental',
    'pregnan\\w*',
    'genetic',
    'biometric',
    'sexuality',
    'sexual orientation',
    'sex life',
    'gender',
    'trans',
    // Race, beliefs and membership (Article 9)
    'race',
    'racial',
    'ethnicity',
    'ethnic',
    'religion',
    'religious',
    'faith',
    'beliefs?',
    'political',
    'trade unions?',
    // Criminal-record data (Article 10)
    'convictions?',
    'convicted',
    'criminal',
    'offences?',
    'cautions?',
    'arrest\\w*',
    'police',
    'dbs',
    // Identifying details and credentials we never collect
    'date of birth',
    'home address',
    'postcode',
    'passwords?',
    'pin',
    'bank',
    'sort code',
    'card number',
  ]
    // Words split by more than one space, or a line break, still match.
    .map((term) => term.replaceAll(' ', '\\s+'))
    .join('|')})\\b`,
  'i',
)

/** Every locale's entries, so a translation can't carry what en-GB doesn't. */
function localeText(text: unknown): Map<string, unknown> {
  const all = new Map<string, unknown>()
  if (typeof text !== 'object' || text === null || Array.isArray(text)) return all
  for (const [locale, entries] of Object.entries(text)) {
    if (typeof entries !== 'object' || entries === null || Array.isArray(entries)) continue
    for (const [key, value] of Object.entries(entries)) all.set(`${locale}\u0000${key}`, value)
  }
  return all
}

/** Whether a version has a sensitive term anywhere in its text. */
export function hasSensitiveTerm(text: unknown): boolean {
  return [...localeText(text).values()].some(
    (value) => typeof value === 'string' && SENSITIVE_TERMS.test(normaliseForChecks(value)),
  )
}
