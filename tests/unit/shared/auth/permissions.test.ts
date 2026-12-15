import { describe, expect, it } from 'vitest'
import {
  freshPermissions,
  knownRoles,
  permissions,
  permissionsFor,
  rolePermissions,
} from '../../../../shared/auth/permissions'
import { p4Roles } from '../../../../shared/privacy/roles'
import { authConfig, issuerAllowed } from '../../../../server/utils/auth/config'

// The P4 role map (plan 5.4, #174). These are the rules a change to the map
// has to argue with in review.
describe('role permissions', () => {
  it('cover every P4 role and name only known permissions', () => {
    expect(Object.keys(rolePermissions).sort()).toEqual([...p4Roles].sort())
    for (const granted of Object.values(rolePermissions)) {
      for (const permission of granted) expect(permissions).toContain(permission)
    }
  })

  it('let only the safeguarding lead and deputy read safeguarding (SG6)', () => {
    const readers = p4Roles.filter((role) => rolePermissions[role].includes('safeguarding.read'))
    expect(readers).toEqual(['safeguarding_lead'])
  })

  it('give the developer no personal data', () => {
    expect(rolePermissions.developer).toEqual(['system.health'])
  })

  it('need a fresh passkey for publishing, second approval, export, delete, safeguarding and the sensitive people actions', () => {
    expect([...freshPermissions].sort()).toEqual(
      [
        'forms.approve_second',
        'forms.publish',
        'safeguarding.read',
        'submissions.delete',
        'submissions.export',
        // ADR-0016 "Who may do what" (#230).
        'people.suspend',
        'people.close',
        'roles.grant',
        'passkeys.reset',
      ].sort(),
    )
  })

  it('give the people admin permissions only to the roles ADR-0016 names (#230)', () => {
    const holders = (permission: (typeof permissions)[number]) =>
      p4Roles.filter((role) => rolePermissions[role].includes(permission))
    expect(holders('people.invite')).toEqual(['secretary', 'trustee'])
    expect(holders('people.suspend')).toEqual(['safeguarding_lead'])
    expect(holders('people.close')).toEqual(['secretary', 'trustee'])
    expect(holders('roles.grant')).toEqual(['secretary', 'trustee'])
    expect(holders('groups.manage')).toEqual(['central_team', 'secretary'])
    expect(holders('passkeys.reset')).toEqual(['secretary', 'trustee'])
    // Reading the list goes no wider than the roles that act on people or groups.
    expect(holders('people.read')).toEqual([
      'central_team',
      'secretary',
      'safeguarding_lead',
      'trustee',
    ])
  })

  it('add up across roles, and ignore roles the platform does not know', () => {
    const roles = knownRoles(['chair', 'owner', 42, 'central_team'])
    expect(roles).toEqual(['central_team', 'chair'])
    expect([...permissionsFor(roles)].sort()).toEqual(
      [
        'audit.read',
        'groups.manage',
        'people.read',
        'safeguarding.hand_over',
        'submissions.move',
        'submissions.read',
      ].sort(),
    )
    expect(knownRoles('secretary')).toEqual([])
  })

  it('take the hyphenated keys Kinmeet mail uses by default (#186)', () => {
    expect(
      knownRoles(['central-team', 'group-safeguarding-contact', 'safeguarding-lead', 'chair']),
    ).toEqual(['group_safeguarding_contact', 'central_team', 'safeguarding_lead', 'chair'])
    expect(knownRoles(['central-team', 'central_team'])).toEqual(['central_team'])
    // Only the separator differs: anything else still has to match exactly.
    expect(knownRoles(['Central-Team', 'central--team', 'central team', '-chair'])).toEqual([])
  })
})

describe('sign-in settings', () => {
  const env = {
    OIDC_ISSUER: 'https://mail.example.org',
    OIDC_CLIENT_ID: 'test-client',
    OIDC_CLIENT_SECRET: 'test-secret',
    OIDC_ADDRESS_DOMAIN: 'example.org',
    AUTH_SECRET: 'a'.repeat(32),
  }

  it('accept a complete configuration', () => {
    expect(authConfig(env)).not.toBeNull()
  })

  it.each([
    ['no client id', { OIDC_CLIENT_ID: '' }],
    ['no client secret', { OIDC_CLIENT_SECRET: undefined }],
    ['a short AUTH_SECRET', { AUTH_SECRET: 'a'.repeat(31) }],
    ['a plain-http issuer', { OIDC_ISSUER: 'http://mail.example.org' }],
    ['an issuer with a path ending in a slash', { OIDC_ISSUER: 'https://mail.example.org/' }],
    ['no address domain', { OIDC_ADDRESS_DOMAIN: '' }],
  ])('fail closed with %s', (_name, change) => {
    expect(authConfig({ ...env, ...change })).toBeNull()
  })

  it('allow plain http on localhost for local runs only', () => {
    expect(issuerAllowed('http://localhost:8787', 'local')).toBe(true)
    expect(issuerAllowed('http://localhost:8787', 'staging')).toBe(false)
  })
})
