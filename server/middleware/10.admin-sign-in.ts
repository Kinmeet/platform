import { defineEventHandler } from 'h3'
import { guardAdminRequest, isAdminPath } from '../utils/admin/guard'

// Runs after 00.security-headers.ts, so its refusals carry the P5 headers.
// Every request to the admin pages or their API needs a signed-in person
// (#174, ADR-0011). Everything else passes straight through.
export default defineEventHandler(async (event) => {
  if (!isAdminPath(event.path)) return
  const refusal = await guardAdminRequest(event)
  if (refusal) return refusal
})
