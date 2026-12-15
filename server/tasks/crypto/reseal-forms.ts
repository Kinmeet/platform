import type { D1Database } from '@cloudflare/workers-types'
import { resealForms, sealedDbFromEnv, type ResealCounts } from '../../forms/sealing'

/**
 * Daily re-sealing job (ADR-0015, #224), on the same cron as the deletion job. Seals form data
 * stored in clear before migration 0016, and data sealed with an older key during a rotation, a
 * batch at a time. Logs counts only.
 *
 * Without the keys it logs a code and throws, so the cron run shows as an exception rather than a
 * silent success: data left in clear must not go unnoticed.
 */
export default defineTask<ResealCounts>({
  meta: {
    name: 'crypto:reseal-forms',
    description: 'Seal form data left in clear or under an older key (plan 22)',
  },
  async run({ context }) {
    const env = (context as { cloudflare?: { env?: { DB?: D1Database } } }).cloudflare?.env
    const sdb = env?.DB ? await sealedDbFromEnv(env, env.DB) : null
    if (!sdb) {
      console.error(JSON.stringify({ code: 'reseal_keys_missing' }))
      throw new Error('reseal_keys_missing')
    }
    let sealed: ResealCounts
    try {
      sealed = await resealForms(sdb)
    } catch {
      // Neither the D1 error nor the crypto error is logged: either could quote a value.
      console.error(JSON.stringify({ code: 'reseal_failed' }))
      throw new Error('reseal_failed')
    }
    // Values that would not open were left as they were: report the run as failed, with counts.
    if (sealed.failed > 0) {
      console.error(JSON.stringify({ code: 'reseal_values_unopened', sealed }))
      throw new Error('reseal_values_unopened')
    }
    console.log(JSON.stringify({ code: 'reseal_done', sealed }))
    return { result: sealed }
  },
})
