// How a calculated value reads, on the form as it is filled in and beside a response's answers.
// The value is what the engine worked out; this only words it. Money is in pence.
import type { Calculation, CalculationType } from './engine/types'

export type Figure = string | number | boolean | null | undefined

/** What a calculation is called where people read it. */
export const figureName = (c: Pick<Calculation, 'label' | 'key'>): string =>
  c.label?.trim() || c.key

/** A value for people to read: money in pounds, a share as a percentage. */
export function figureText(type: CalculationType, value: Figure, locale = 'en-GB'): string {
  if (value === null || value === undefined || value === '') return ''
  if (typeof value === 'boolean' || typeof value === 'string') return String(value)
  if (type === 'money')
    return new Intl.NumberFormat(locale, { style: 'currency', currency: 'GBP' }).format(value / 100)
  if (type === 'percent')
    return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(
      value,
    )
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value)
}
