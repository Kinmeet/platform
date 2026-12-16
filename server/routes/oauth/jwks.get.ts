import { defineEventHandler, setResponseHeaders } from 'h3'
import { currentSigningKey, jwks } from '../../identity/provider/keys'
import { nowSeconds } from '../../identity/store'
import { providerContext, providerUnavailable } from '../../utils/oauth/http'

/**
 * The provider's public signing keys (#233, ADR-0016). Public keys only:
 * the private halves stay sealed in D1. The first request makes the first
 * key, so a client that reads this before anyone has signed in still finds
 * the key its tokens will be signed with. Any origin may read it, and it
 * may be cached for five minutes; a retired key stays published for a day.
 */
export default defineEventHandler(async (event) => {
  const ctx = await providerContext(event)
  if (!ctx) return providerUnavailable(event)
  const now = nowSeconds()
  let document = await jwks(ctx.store, now)
  if (document.keys.length === 0) {
    await currentSigningKey(ctx.store, now)
    document = await jwks(ctx.store, now)
  }
  setResponseHeaders(event, {
    'Cache-Control': 'public, max-age=300',
    'Access-Control-Allow-Origin': '*',
    'Content-Type': 'application/jwk-set+json',
    'X-Robots-Tag': 'noindex, nofollow',
  })
  return JSON.stringify(document)
})
