import { describe, expect, it } from 'vitest'
import { purposes } from '../../../../shared/privacy/purposes'
import {
  addMonths,
  deleteAfterEvent,
  deleteAfterReceipt,
  nowSeconds,
  retentionRule,
} from '../../../../server/utils/retention'

const at = (iso: string) => nowSeconds(new Date(iso))

describe('retention dates', () => {
  it('adds calendar months in UTC', () => {
    expect(addMonths(at('2026-10-25T21:30:00Z'), 12)).toBe(at('2027-10-25T21:30:00Z'))
    expect(addMonths(at('2026-10-25T00:00:00Z'), 6)).toBe(at('2027-04-25T00:00:00Z'))
  })

  it('clamps to the last day of a shorter month', () => {
    expect(addMonths(at('2026-08-31T12:00:00Z'), 6)).toBe(at('2027-02-28T12:00:00Z'))
    expect(addMonths(at('2027-08-31T12:00:00Z'), 6)).toBe(at('2028-02-29T12:00:00Z'))
    expect(addMonths(at('2028-02-29T12:00:00Z'), 12)).toBe(at('2029-02-28T12:00:00Z'))
  })
})

// The seeded purposes must give the dates P3 sets (docs/database.md).
describe('seeded purposes', () => {
  it('keeps say hello messages 12 months after receipt, then after each reply', () => {
    const rule = retentionRule(purposes.say_hello)
    const received = at('2026-11-01T09:00:00Z')
    expect(deleteAfterReceipt(rule, received, received)).toBe(at('2027-11-01T09:00:00Z'))
    // A form's closing date plays no part when the rule counts from a reply.
    expect(deleteAfterReceipt(rule, received, at('2027-06-01T00:00:00Z'))).toBe(
      at('2027-11-01T09:00:00Z'),
    )
    expect(deleteAfterEvent(rule, at('2027-01-15T09:00:00Z'))).toBe(at('2028-01-15T09:00:00Z'))
  })

  it('keeps trustee applications until 6 months after the round closes by default', () => {
    const rule = retentionRule(purposes.trustee_application)
    const received = at('2026-11-01T09:00:00Z')
    const roundCloses = at('2027-01-31T23:59:59Z')
    expect(deleteAfterReceipt(rule, received, roundCloses)).toBe(at('2027-07-31T23:59:59Z'))
  })

  it('counts a trustee application from receipt if the round has already closed', () => {
    const rule = retentionRule(purposes.trustee_application)
    const received = at('2027-02-10T09:00:00Z')
    const roundCloses = at('2027-01-31T23:59:59Z')
    expect(deleteAfterReceipt(rule, received, roundCloses)).toBe(at('2027-08-10T09:00:00Z'))
  })

  it('keeps trustee applications 6 months after the outcome is told', () => {
    const rule = retentionRule(purposes.trustee_application)
    expect(deleteAfterEvent(rule, at('2027-02-01T10:00:00Z'))).toBe(at('2027-08-01T10:00:00Z'))
  })

  // Every other volunteer role's application follows the trustee rule (the founder, 16 December
  // 2026), so a change to its months or its backstop fails here (Ezra, #415).
  it('keeps volunteer applications until 6 months after the round closes by default', () => {
    const rule = retentionRule(purposes.volunteer_application)
    const received = at('2026-11-01T09:00:00Z')
    const roundCloses = at('2027-01-31T23:59:59Z')
    expect(deleteAfterReceipt(rule, received, roundCloses)).toBe(at('2027-07-31T23:59:59Z'))
  })

  it('counts a volunteer application from receipt if the round has already closed', () => {
    const rule = retentionRule(purposes.volunteer_application)
    const received = at('2027-02-10T09:00:00Z')
    const roundCloses = at('2027-01-31T23:59:59Z')
    expect(deleteAfterReceipt(rule, received, roundCloses)).toBe(at('2027-08-10T09:00:00Z'))
  })

  it('keeps volunteer applications 6 months after the outcome is told', () => {
    const rule = retentionRule(purposes.volunteer_application)
    expect(deleteAfterEvent(rule, at('2027-02-01T10:00:00Z'))).toBe(at('2027-08-01T10:00:00Z'))
  })

  it('lets a form shorten the period but never lengthen it', () => {
    expect(retentionRule(purposes.say_hello, 3).months).toBe(3)
    expect(retentionRule(purposes.say_hello, 24).months).toBe(12)
  })
})
