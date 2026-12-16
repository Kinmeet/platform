/**
 * What the identity module needs to read and write people (ADR-0016).
 *
 * Every function here takes an `IdentityStore` rather than reaching for
 * globals, so routes build one from `hub:db` and the Worker's secrets, and
 * tests build one from the test D1 and made-up keys.
 */
import type { D1Database } from '@cloudflare/workers-types'
import { drizzle, type DrizzleD1Database } from 'drizzle-orm/d1'
import { dataKeyringFromEnv, type DataKeyring } from '../crypto/envelope'
import * as identitySchema from '../db/schema/identity'

export type IdentityDb = DrizzleD1Database<typeof identitySchema>

export interface IdentityStore {
  db: IdentityDb
  /** Standard-tier keys for the sealed columns (ADR-0015). */
  ring: DataKeyring
  /** `BLIND_INDEX_KEY`, for sign-in address lookups. */
  blindIndexKey: string
}

/** A Drizzle client for the identity tables on a raw D1 binding. */
export function identityDb(d1: D1Database): IdentityDb {
  return drizzle(d1 as never, { schema: identitySchema })
}

/**
 * The D1 binding under a store's Drizzle client, for a change that must be
 * written in one D1 batch with a statement Drizzle doesn't describe, such as
 * an audit entry (`audit_log` is not described for Drizzle yet, ADR-0017).
 */
export function rawD1(store: Pick<IdentityStore, 'db'>): D1Database {
  return (store.db as unknown as { $client: D1Database }).$client
}

/**
 * The store from a Worker's bindings, or `null` when a key is not set up, so
 * the caller answers 503 rather than storing anything in the clear.
 */
export async function identityStoreFromEnv(env: {
  DB?: D1Database
  BLIND_INDEX_KEY?: string
  DATA_KEY?: string
  DATA_KEY_PREVIOUS?: string
}): Promise<IdentityStore | null> {
  const ring = await dataKeyringFromEnv(env)
  if (!ring || !env.DB || !env.BLIND_INDEX_KEY || env.BLIND_INDEX_KEY.length < 32) return null
  return { db: identityDb(env.DB), ring, blindIndexKey: env.BLIND_INDEX_KEY }
}

/** Times in the identity tables are Unix seconds. */
export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000)
}

/** Errors carry a code only, never a value (privacy rule). */
export class IdentityError extends Error {
  constructor(readonly code: IdentityErrorCode) {
    super(code)
    this.name = 'IdentityError'
  }
}

export type IdentityErrorCode =
  | 'address_taken'
  | 'mailbox_taken'
  | 'mailbox_invalid'
  | 'call_name_invalid'
  | 'address_invalid'
  | 'person_not_found'
  | 'person_closed'
  | 'group_not_found'
  | 'group_slug_taken'
  | 'group_loop'
  | 'not_a_team'
  | 'not_a_local_group'
  | 'role_unknown'
  | 'role_not_for_own_email'
  | 'role_needs_scope'
  | 'role_scope_not_allowed'
  | 'assignment_not_found'
  | 'group_slug_invalid'
  | 'group_name_invalid'
  | 'role_team_not_allowed'
  | 'membership_is_role_grant'
  | 'two_people_required'
  | 'own_role_change'
  | 'safeguarding_team_not_nestable'
  | 'redirect_uri_invalid'
  | 'client_name_invalid'
  | 'client_not_found'
  | 'client_is_public'
  | 'authorisation_request_invalid'
  | 'ceremony_invalid'
  | 'passkey_invalid'
  | 'passkey_not_found'
  | 'passkey_counter_stale'
  | 'cannot_sign_in'
  | 'enrolment_link_invalid'
  | 'enrolment_not_for_own_email'
  | 'email_link_invalid'
