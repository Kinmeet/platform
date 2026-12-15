import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  findClient,
  isAllowedRedirectUri,
  isRegisteredRedirectUri,
  registerClient,
  setClientDisabled,
  setRedirectUris,
  verifyClientSecret,
} from '../../../../../server/identity/provider/clients'
import { IdentityError, type IdentityStore } from '../../../../../server/identity/store'
import { ACTOR, addClient, emptyTables, makeStore, NOW, REDIRECT } from './fixtures'

let store: IdentityStore

beforeEach(async () => {
  store = await makeStore()
  await emptyTables()
})

describe('redirect URLs', () => {
  it('accepts only the registered URL, character for character', async () => {
    const { clientId } = await addClient(store)
    const client = (await findClient(store, clientId))!
    expect(isRegisteredRedirectUri(client, REDIRECT)).toBe(true)
    for (const nearMiss of [
      `${REDIRECT}/`, // trailing slash
      `${REDIRECT}/extra`, // extra path
      'https://client.example.org/auth/callbac', // shorter path
      'https://client.example.org:8443/auth/callback', // different port
      'https://client.example.org:443/auth/callback', // default port written out
      'https://client.example.org/Auth/Callback', // case in the path
      'https://CLIENT.example.org/auth/callback', // case in the host
      `${REDIRECT}?next=1`, // query added
      `${REDIRECT}#top`, // fragment added
      'http://client.example.org/auth/callback', // plain http
      'https://evil.client.example.org/auth/callback', // a subdomain
      'https://client.example.org.evil.example/auth/callback', // a longer host
      'https://*.example.org/auth/callback', // a wildcard
      'https://client.example.org/auth/%63allback', // percent-encoded
      ' https://client.example.org/auth/callback', // leading space
    ]) {
      expect(isRegisteredRedirectUri(client, nearMiss), nearMiss).toBe(false)
    }
  })

  it('refuses to register wildcard-shaped, non-https or unusual URLs', () => {
    expect(isAllowedRedirectUri(REDIRECT)).toBe(true)
    expect(isAllowedRedirectUri('https://client.example.org/')).toBe(true)
    expect(isAllowedRedirectUri('https://client.example.org/cb?app=mail')).toBe(true)
    for (const bad of [
      'https://*.preview.example.org/auth/callback',
      'https://*/auth/callback',
      'https://client.example.org/*',
      'https://client.example.org/auth/callback*',
      'http://client.example.org/auth/callback',
      'http://localhost:3000/auth/callback',
      'javascript:alert(1)',
      'https://user:pass@client.example.org/cb',
      'https://client.example.org/cb#fragment',
      'https://client.example.org/cb#',
      'https://CLIENT.example.org/cb', // not as the parser writes it
      'https://client.example.org:443/cb',
      'https://client.example.org', // no path: the parser adds a slash
      'https://client.example.org/a/../cb',
      '/auth/callback',
      `https://client.example.org/${'a'.repeat(500)}`,
    ]) {
      expect(isAllowedRedirectUri(bad), bad).toBe(false)
    }
  })

  it('refuses registration with a bad URL, and the database refuses a wildcard too', async () => {
    const attempt = registerClient(
      store,
      {
        name: 'Sample Client',
        redirectUris: ['https://*.preview.example.org/cb'],
        confidential: false,
      },
      ACTOR,
      NOW,
    )
    await expect(attempt).rejects.toThrow(IdentityError)
    await expect(
      registerClient(
        store,
        { name: 'Sample Client', redirectUris: [], confidential: false },
        ACTOR,
      ),
    ).rejects.toThrow('redirect_uri_invalid')
    await expect(
      env.DB.prepare(
        `INSERT INTO oidc_clients (id, client_id, name, redirect_uris, created_by, created_at, updated_at)
         VALUES ('test-client-1', 'kmc_test_client_0001', 'Sample', '["https://*.example.org/cb"]', 'test', ?, ?)`,
      )
        .bind(NOW, NOW)
        .run(),
    ).rejects.toThrow(/CHECK/)
  })

  it('replaces redirect URLs with the same checks', async () => {
    const { id, clientId } = await addClient(store)
    await setRedirectUris(store, id, ['https://client.example.org/new'], NOW)
    const client = (await findClient(store, clientId))!
    expect(isRegisteredRedirectUri(client, REDIRECT)).toBe(false)
    expect(isRegisteredRedirectUri(client, 'https://client.example.org/new')).toBe(true)
    await expect(setRedirectUris(store, id, ['https://*.example.org/new'], NOW)).rejects.toThrow(
      'redirect_uri_invalid',
    )
  })
})

describe('client secrets', () => {
  it('keeps only a hash of a confidential client secret and checks it', async () => {
    const { id, clientId, clientSecret } = await addClient(store, true)
    expect(clientSecret).toMatch(/^kmcs_/)
    const raw = await env.DB.prepare('SELECT * FROM oidc_clients WHERE id = ?')
      .bind(id)
      .first<Record<string, unknown>>()
    expect(JSON.stringify(raw)).not.toContain(clientSecret!)
    expect(raw!.client_secret_hash).toMatch(/^[0-9a-f]{64}$/)

    const client = (await findClient(store, clientId))!
    expect(await verifyClientSecret(client, clientSecret)).toBe(true)
    expect(await verifyClientSecret(client, `${clientSecret}x`)).toBe(false)
    expect(await verifyClientSecret(client, null)).toBe(false)
  })

  it('lets a public client in without a secret only', async () => {
    const { clientId, clientSecret } = await addClient(store, false)
    expect(clientSecret).toBeNull()
    const client = (await findClient(store, clientId))!
    expect(await verifyClientSecret(client, null)).toBe(true)
    expect(await verifyClientSecret(client, 'kmcs_made_up')).toBe(false)
  })

  it('finds clients by their public id only, and can switch one off', async () => {
    const { id, clientId } = await addClient(store)
    expect(await findClient(store, 'kmc_unknown_client_00000')).toBeNull()
    expect(await findClient(store, `${clientId} `)).toBeNull()
    expect(await findClient(store, null)).toBeNull()
    await setClientDisabled(store, id, true, NOW)
    expect((await findClient(store, clientId))?.disabled).toBe(true)
  })
})
