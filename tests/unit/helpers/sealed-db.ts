import type { D1Database } from '@cloudflare/workers-types'
import { sealedDbFromEnv, type SealedDb } from '../../../server/forms/sealing'

/**
 * Made-up standard-tier keys (ADR-0015), fixed for the whole run so every test file and route
 * call opens what another sealed. They are generated fresh per run and never leave it.
 */
const raw = crypto.getRandomValues(new Uint8Array(32))
export const TEST_DATA_KEY = `v1.${btoa(String.fromCharCode(...raw))}`
export const TEST_BLIND_INDEX_KEY = 'made-up blind index key for tests, 32 chars or more'

/** The bindings a route needs for sealed form data. */
export const SEALING_ENV = { DATA_KEY: TEST_DATA_KEY, BLIND_INDEX_KEY: TEST_BLIND_INDEX_KEY }

/** The test database with the made-up keys. */
export async function sealedDb(db: D1Database): Promise<SealedDb> {
  const sdb = await sealedDbFromEnv(SEALING_ENV, db)
  if (!sdb) throw new Error('test keys refused')
  return sdb
}
