// Dates as Kinmeet reads them: UK time, whatever the server's or the browser's clock says.

/**
 * Today's date in the UK, as `YYYY-MM-DD`. The `en-CA` locale writes dates in that order, and
 * the `Europe/London` time zone moves the day over at UK midnight, summer time included.
 */
export function ukToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(now)
}
