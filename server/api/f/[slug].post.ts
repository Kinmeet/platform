import { defineEventHandler, setResponseHeader, setResponseStatus } from 'h3'
import { submitResponse } from '../../forms/submit'

/** Sends one response to an ADR-0011 form (#173). See `server/forms/submit.ts` for the checks. */
export default defineEventHandler(async (event) => {
  const reply = await submitResponse(event)
  setResponseStatus(event, reply.status)
  setResponseHeader(event, 'Cache-Control', 'no-store')
  if (reply.status === 429) setResponseHeader(event, 'Retry-After', 60)
  return reply.body
})
