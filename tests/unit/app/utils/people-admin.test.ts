import { describe, expect, it } from 'vitest'
import { mailboxFrom } from '../../../../app/utils/people-admin'
import { cleanMailbox } from '../../../../server/identity/people'

// The mailbox suggested from a community name on the add-a-person form (E3). Every suggestion
// must pass the server's own mailbox check, so the admin is never offered one it refuses for its
// shape. Made-up names only.
describe('mailboxFrom', () => {
  it('lower-cases the name, takes accents off and joins words with dots', () => {
    expect(mailboxFrom('Test Ash')).toBe('test.ash')
    expect(mailboxFrom('Test Zoë Örn')).toBe('test.zoe.orn')
    expect(mailboxFrom('  Sample   Birch  ')).toBe('sample.birch')
  })

  it('keeps only letters, numbers, dots and dashes, never two dots or an end dot', () => {
    expect(mailboxFrom("Test O'Hare-Smith!")).toBe('test.ohare-smith')
    expect(mailboxFrom('Test . - . Name')).toBe('test.name')
    expect(mailboxFrom('-Test-')).toBe('test')
    expect(mailboxFrom('✨ Test ✨')).toBe('test')
  })

  it('gives nothing when the name has nothing usable', () => {
    expect(mailboxFrom('✨✨')).toBe('')
    expect(mailboxFrom('')).toBe('')
  })

  it('always fits the server mailbox rule when it gives something', () => {
    const names = [
      'Test Ash',
      'Test Zoë Örn',
      "Test O'Hare-Smith!",
      'Test . - . Name',
      'Sample--Group..Name',
      'x',
      'Test '.repeat(30),
      'A'.repeat(70),
      'Test 123 Number',
      'Test_Under_Score',
    ]
    for (const name of names) {
      const suggested = mailboxFrom(name)
      expect(suggested.length).toBeGreaterThan(0)
      expect(cleanMailbox(suggested)).toBe(suggested)
    }
  })
})
