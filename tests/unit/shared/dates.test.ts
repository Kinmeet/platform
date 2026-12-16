import { describe, expect, it } from 'vitest'
import { ukToday } from '../../../shared/dates'

// Today as the forms engine reads it: the date in the UK, whatever the clock's own time zone (#216).
describe('ukToday', () => {
  it('writes the date as year, month and day', () => {
    expect(ukToday(new Date('2026-03-05T12:00:00Z'))).toBe('2026-03-05')
  })

  it('moves the day over at UK midnight in winter, which is midnight UTC', () => {
    expect(ukToday(new Date('2026-12-14T23:59:59Z'))).toBe('2026-12-14')
    expect(ukToday(new Date('2026-12-15T00:00:00Z'))).toBe('2026-12-15')
  })

  it('moves the day over at UK midnight in summer time, an hour before midnight UTC', () => {
    expect(ukToday(new Date('2026-07-14T22:59:59Z'))).toBe('2026-07-14')
    expect(ukToday(new Date('2026-07-14T23:00:00Z'))).toBe('2026-07-15')
  })
})
