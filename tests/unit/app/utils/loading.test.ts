import { describe, expect, it } from 'vitest'
import { isLoading } from '../../../../app/utils/loading'

// A browser-only fetch is idle during the server render, so idle must count as loading, or the
// server renders the empty state and the browser swaps in the list (a hydration mismatch, D1).
describe('isLoading', () => {
  it('counts idle and pending with no data as loading', () => {
    expect(isLoading('idle', undefined)).toBe(true)
    expect(isLoading('idle', null)).toBe(true)
    expect(isLoading('pending', undefined)).toBe(true)
  })

  it('is not loading once there is data to show, even while refreshing', () => {
    expect(isLoading('pending', { ok: true })).toBe(false)
    expect(isLoading('idle', [])).toBe(false)
  })

  it('is not loading when the fetch has finished or failed', () => {
    expect(isLoading('success', undefined)).toBe(false)
    expect(isLoading('error', undefined)).toBe(false)
  })
})
